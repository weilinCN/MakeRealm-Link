"""Integration checks using real loopback HTTP, cookies, WebSockets and disk.

From the repository root: python -m unittest discover -s tests -v
No user accounts, network services, or API keys are needed.
"""
import asyncio
import base64
import sqlite3
import time
import tempfile
import unittest
import uuid
from pathlib import Path

import aiohttp
from aiohttp.test_utils import TestServer

import server


PASSWORD = "sample-test-passphrase"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
    "+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
# Container prefix to test MIME and byte-range handling, not playback.
MP4_HEADER = bytes.fromhex("000000186674797069736f6d0000020069736f6d69736f32")


class Chat(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        await self.start()

    async def start(self):
        self.site = TestServer(server.create_app(data=self.data))
        await self.site.start_server()
        self.addAsyncCleanup(self.site.close)

    def browser(self):
        origin = str(self.site.make_url("/")).rstrip("/")
        session = aiohttp.ClientSession(
            base_url=origin, headers={"Origin": origin},
            cookie_jar=aiohttp.CookieJar(unsafe=True),  # allow loopback IP
            timeout=aiohttp.ClientTimeout(total=10),
        )
        self.addAsyncCleanup(session.close)
        return session

    async def api(self, client, path, payload=None, *, form=None):
        method = "GET" if payload is None and form is None else "POST"
        async with client.request(method, path, json=payload, data=form) as res:
            body = await res.json()
            self.assertIn(res.status, (200, 201), (path, body))
            return body

    async def account(self, name, action="register"):
        client = self.browser()
        await self.api(client, "/api/" + action, {"username": name, "password": PASSWORD})
        return client

    async def group(self):
        alice = await self.account("Alice")
        bob = await self.account("Bob")
        room = (await self.api(alice, "/api/rooms", {"name": "产品设计"}))["rooms"][0]
        self.room = f"/api/rooms/{room['id']}"
        self.messages = self.room + "/messages"
        joined = await self.api(bob, "/api/join", {"invite": room["invite"]})
        self.assertFalse(joined["rooms"][0].get("invite"))
        self.assertEqual(len(joined["rooms"][0]["members"]), 2)
        return alice, bob, room

    async def socket(self, client):
        ws = await client.ws_connect("/ws")
        self.addAsyncCleanup(ws.close)
        return ws

    async def next_message(self, ws):
        async with asyncio.timeout(4):
            while True:
                event = await ws.receive_json()
                if event["type"] == "message":
                    return event["message"]

    async def test_room_private_invitation_filter(self):
        alice, bob, _ = await self.group()
        pair = 'a' * 64 + '.' + 'B' * 64
        for text in ('请看\nhttps://example.test/connect#' + pair + '.mention.keep',
                     'https://example.test/desk#' + pair + '.device', '/DESK#' + pair + '.helper'):
            for ai in (True, False):
                async with alice.post(self.messages, json=dict(text=text, ai=ai)) as response:
                    self.assertEqual(response.status, 400)
                    self.assertNotIn(pair, await response.text())
            form = aiohttp.FormData()
            form.add_field('text', text)
            form.add_field('file', PNG, filename='preview.png', content_type='image/png')
            async with alice.post(self.messages, data=form) as response:
                self.assertEqual(response.status, 400)
        self.assertFalse(list((self.data / 'files').iterdir()))
        self.assertEqual((await self.api(bob, self.messages))['messages'], [])
        for text in ('介绍 https://example.test/desk 与 https://example.test/connect',
                     '/desk#help /connect?version=1 #apply=example /connect#' + pair[:-1]):
            self.assertEqual((await self.api(alice, self.messages, dict(text=text)))['text'], text)

    async def test_room_agents(self):
        alice, bob, room = await self.group()
        other = await self.account('Bob', 'login')
        outside = await self.account('Carol')
        path = self.room + '/agents'
        join = dict(op='join', name='设计助理', provider='codex')

        async def denied(client, target, data, code=403):
            async with client.post(target, json=data) as response:
                self.assertEqual(response.status, code, await response.text())

        await denied(outside, path, join)
        async with bob.post(path, json=join) as response:
            data = await response.json()
            cookie = response.cookies['mrl_agent']
            self.assertTrue(cookie['httponly'])
            self.assertEqual(cookie['samesite'], 'Strict')
            self.assertNotIn(cookie.value, str(data))
        aid = data['joinedId']
        self.assertEqual(data['policy'], 'context')
        await self.api(alice, path, dict(op='policy', policy='mention'))
        self.assertEqual((await self.api(bob, path))['policy'], 'mention')
        self.assertEqual(data['agents'], [dict(name=join['name'], provider='codex', id=aid,
                                              owner=2, mineHere=True)])
        self.assertEqual((await self.api(bob, path, join))['joinedId'], aid)
        paired = (await self.api(bob, path, dict(join, provider='paired')))['joinedId']
        self.assertNotEqual(paired, aid)
        for client in [other, alice]:
            self.assertFalse((await self.api(client, path))['agents'][0]['mineHere'])
        msg = dict(agentId=aid, agentName='ignored', ai=False, nonce='local-one', text='收到')
        await denied(alice, self.messages, msg)
        await denied(other, self.messages, msg)
        ws = await self.socket(alice)
        sent = await self.api(bob, self.messages, msg)
        self.assertEqual(await self.next_message(ws), sent)
        self.assertEqual(sent['agentName'], join['name'])
        self.assertTrue(sent['ai'])
        for client in (alice, bob):
            last = (await self.api(client, '/api/me'))['rooms'][0]['last']
            for field in ('id', 'ai', 'agentId', 'agentName', 'agentProvider', 'user'):
                self.assertEqual(last[field], sent[field])
        self.assertEqual(sent, await self.api(bob, self.messages, msg))
        await denied(bob, self.messages, dict(msg, mentionId=paired), 400)
        await denied(bob, self.messages, dict(msg, agentId=paired), 409)
        ping = await self.api(alice, self.messages, dict(text='请看', mentionId=aid))
        self.assertEqual(ping['mentionName'], join['name'])
        self.assertFalse(ping['ai'])
        last = (await self.api(bob, '/api/me'))['rooms'][0]['last']
        self.assertNotIn('agentId', last)
        self.assertEqual(last['mentionId'], aid)
        await denied(bob, path, dict(op='policy', policy='off'))
        await self.api(alice, path, dict(op='policy', policy='off'))
        await denied(alice, path, join)
        await denied(bob, self.messages, dict(text='legacy', ai=True))
        await denied(bob, self.messages, dict(msg, nonce='off'))
        await denied(alice, self.messages, dict(text='hey', mentionId=aid))
        await self.api(alice, self.messages, dict(text='human'))
        await self.api(alice, path, dict(op='policy', policy='context'))
        second = (await self.api(bob, '/api/rooms', dict(name='Another')))['selectedRoom']
        await denied(bob, f'/api/rooms/{second}/messages', dict(msg, nonce='second'))
        await self.api(alice, path, dict(op='remove', id=aid))
        await denied(bob, self.messages, dict(msg, nonce='removed'))
        await self.api(bob, self.room + '/leave', {})
        self.assertEqual((await self.api(alice, path))['agents'], [])
        history = (await self.api(alice, self.messages))['messages']
        self.assertEqual(history[:2], [sent, ping])
        current = (await self.api(alice, '/api/me'))['rooms'][0]
        await self.api(bob, '/api/join', {'invite':current['invite']})
        await denied(bob, self.messages, dict(msg, nonce='rejoin', agentId=paired))

    async def test_auth_and_logout(self):
        client = self.browser()
        with self.assertRaises(aiohttp.WSServerHandshakeError):
            await client.ws_connect("/ws")
        async with client.post("/api/register", json={"username": "Alice", "password": "123"}) as res:
            self.assertEqual(res.status, 400)
        alice = await self.account("Alice")
        async with client.post("/api/login", json={"username": "Alice", "password": "wrong-password"}) as res:
            self.assertEqual(res.status, 401)
        token = alice.cookie_jar.filter_cookies(self.site.make_url("/"))
        async with alice.post("/api/rooms", headers={"Origin": "https://invalid.example"},
                              json={"name": "unexpected"}) as res:
            self.assertEqual(res.status, 403)
        await self.api(alice, "/api/logout", {})
        async with client.post("/api/rooms", cookies=token, json={"name": "unauthorized"}) as res:
            self.assertEqual(res.status, 401)

    async def test_sessions_and_credentials(self):
        a = await self.account("Alice")
        b = self.browser()
        with self.assertRaises(aiohttp.WSServerHandshakeError):
            await a.ws_connect("/ws", headers={"X-MRL-User":"0"})
        async with a.post("/api/rooms", json={"name":"test"}, headers={"X-MRL-User":"2"}) as bad:
            self.assertEqual(bad.status, 401)
        async with a.get("/api/account", headers={"X-MRL-User":"1"}) as good:
            self.assertEqual(good.status, 200)
        self.assertFalse((await self.api(a, "/api/account"))["hasRecovery"])
        async with b.post("/api/login", json={"username":"alice","password":PASSWORD,"remember":True}) as res:
            self.assertEqual(int(res.cookies['mrl_sid']['max-age']), server.SESSION)
        first, second = await self.socket(a), await self.socket(b)
        for client, duration in [(a,43200),(b,server.SESSION)]:
            acc = await self.api(client, "/api/account")
            self.assertEqual(acc["sessions"], 2)
            self.assertAlmostEqual(acc["expires"]-time.time(), duration, delta=5)
        for op in ("password", "revoke", "recovery"):
            async with a.post("/api/account/"+op, json={"password":"wrongSecret"}) as bad:
                self.assertEqual(bad.status,403)
        await self.api(a, "/api/account/revoke", {"password":PASSWORD})
        self.assertEqual((await self.api(a, "/api/account"))["sessions"],1)
        self.assertIn((await second.receive(timeout=2)).type,(aiohttp.WSMsgType.CLOSE,aiohttp.WSMsgType.CLOSED))
        self.assertEqual((await b.get("/api/me")).status,401)
        await self.api(a, "/api/account/recovery", {"password":PASSWORD})
        body={"password":PASSWORD,"newPassword":PASSWORD}
        self.assertEqual((await a.post("/api/account/password",json=body)).status,400)
        body["newPassword"]="雪山和月亮-Blue-Dawn-🌊"
        await self.api(a, "/api/account/password", body)
        self.assertIn((await first.receive(timeout=2)).type,(aiohttp.WSMsgType.CLOSE,aiohttp.WSMsgType.CLOSED))
        self.assertEqual((await a.get("/api/me")).status,401)
        await self.api(b, "/api/login", {"username":"Alice","password":body["newPassword"]})
        self.assertFalse((await self.api(b, "/api/account"))["hasRecovery"])

    async def test_session_expiry_closes_websocket(self):
        c = await self.account("Alice")
        db = sqlite3.connect(self.data / "link.sqlite3")
        try:
            with db:
                db.execute("UPDATE sessions SET expires=?", (int(time.time()) + 2,))
        finally:
            db.close()
        sock = await self.socket(c)
        self.assertIn((await sock.receive(timeout=4)).type,
                      (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.CLOSED))
        self.assertEqual((await c.get("/api/account")).status, 401)

    async def test_one_time_reset(self):
        a = await self.account("Alice")
        b = self.browser()
        socket = await self.socket(a)
        async def generate():
            return (await self.api(a, "/api/account/recovery", {"password":PASSWORD}))["code"]
        old,new = await generate(), await generate()
        self.assertEqual(len(new.replace("-", "")),40)
        self.assertTrue((await self.api(a,"/api/account"))["hasRecovery"])
        body={"username":"Alice","code":old,"newPassword":"a-new-test-password"}
        self.assertEqual((await b.post("/api/reset", json=body)).status,403)
        body["code"]=new.lower()
        results = await asyncio.gather(*(b.post("/api/reset", json=body) for _ in range(2)))
        self.assertEqual(sorted(r.status for r in results),[200,403])
        self.assertIn((await socket.receive(timeout=2)).type,(aiohttp.WSMsgType.CLOSE,aiohttp.WSMsgType.CLOSED))
        self.assertEqual((await a.get("/api/me")).status,401)
        self.assertEqual((await b.post("/api/reset",json=body)).status,403)
        creds={"username":"Alice","password":PASSWORD}
        self.assertEqual((await a.post("/api/login", json=creds)).status,401)
        creds["password"]=body["newPassword"]
        async with b.post("/api/login",json=creds) as res:
            self.assertEqual(res.status,200)
            self.assertFalse(res.cookies['mrl_sid']['max-age'])
        self.assertFalse((await self.api(b, "/api/account"))["hasRecovery"])

    async def test_password_length_boundaries(self):
        client = self.browser()
        # Seven code points, eight UTF-16 code units. Emoji count once.
        short = "雨夜7Q🌿山4"
        initial, changed, restored = short + "!", "绿茶9k🪴湖2?", "Lemon🍋4#"
        longest = "山" * 120 + initial
        for invalid in (short, longest + "x"):
            async with client.post("/api/register", json={"username":"Boundary","password":invalid}) as res:
                self.assertEqual(res.status, 400)
        await self.api(client, "/api/register", {"username":"Long","password":longest})
        await self.api(client, "/api/register", {"username":"Boundary","password":initial})
        async with client.post("/api/account/password", json={"password":initial,"newPassword":short}) as res:
            self.assertEqual(res.status, 400)
        await self.api(client, "/api/account/password", {"password":initial,"newPassword":changed})
        await self.api(client, "/api/login", {"username":"Boundary","password":changed})
        code = (await self.api(client, "/api/account/recovery", {"password":changed}))["code"]
        body = {"username":"Boundary","code":code,"newPassword":short}
        async with client.post("/api/reset", json=body) as res:
            self.assertEqual(res.status, 400)
        await self.api(client, "/api/reset", {**body, "newPassword":restored})
        await self.api(client, "/api/login", {"username":"Boundary","password":restored})

    async def test_password_policy_and_legacy(self):
        c = self.browser()
        name = "legacy-test"
        for weak in ("12345678",name,"12345678901234567890","abcde"*4,"😆"*16,"a"*129):
            async with c.post("/api/register",json={"username":name,"password":weak}) as res:
                self.assertEqual(res.status,400)
        salt=b'unit-test-only'
        digest=await asyncio.to_thread(server.password_hash,"12345678",salt)
        db=sqlite3.connect(self.data / "link.sqlite3")
        try:
            with db:
                db.execute("INSERT INTO users VALUES(NULL,?,?,?,?)",(name,name,salt,digest))
        finally:
            db.close()
        await self.api(c,"/api/login", {"username":name,"password":"12345678"})

    async def test_two_way_delivery_and_manual_ai(self):
        alice, bob, room = await self.group()
        a, b = await self.socket(alice), await self.socket(bob)
        original = {"text": "看一下新方案 ✨", "nonce": uuid.uuid4().hex, "ai": False}
        first = await self.api(alice, self.messages, original)
        self.assertEqual(first["roomId"], room["id"])
        self.assertEqual(first["user"]["username"], "Alice")
        self.assertFalse(first["ai"])
        self.assertEqual(await self.next_message(b), first)
        self.assertEqual(await self.next_message(a), first)
        retry = await self.api(alice, self.messages, original)
        self.assertEqual(retry["id"], first["id"])
        answer = await self.api(bob, self.messages, {
            "text": "已收到。", "ai": True, "replyId": first["id"], "nonce": uuid.uuid4().hex,
        })
        self.assertEqual(await self.next_message(a), answer)
        self.assertEqual(answer["user"]["username"], "Bob")
        self.assertTrue(answer["ai"])
        self.assertEqual(answer["replyId"], first["id"])
        self.assertEqual((await self.api(bob, self.messages))["messages"], [first, answer])
        older = await self.api(alice, self.messages + "?before=" + str(answer["id"]))
        self.assertEqual(older["messages"], [first])

    async def test_invite_rotation_and_expulsion(self):
        alice, bob, room = await self.group()
        outsider = await self.account("Carol")
        outsider_socket = await self.socket(outsider)
        async with bob.post(self.room + "/rotate", json={}) as res:
            self.assertEqual(res.status, 403)
        changed = (await self.api(alice, self.room + "/rotate", {}))["rooms"][0]
        self.assertNotEqual(room["invite"], changed["invite"])
        async with outsider.post("/api/join", json={"invite": room["invite"]}) as res:
            self.assertIn(res.status, (400, 403, 404))
        bob_id = (await self.api(bob, "/api/me"))["user"]["id"]
        await self.api(alice, self.room + "/remove", {"userId": bob_id})
        await self.api(alice, self.messages, {"text": "Private"})
        with self.assertRaises(TimeoutError):
            await asyncio.wait_for(self.next_message(outsider_socket), timeout=0.3)
        for client in (bob, outsider):
            self.assertEqual((await self.api(client, "/api/me"))["rooms"], [])
            async with client.get(self.messages) as res:
                self.assertIn(res.status, (403, 404))
            async with client.post(self.messages, json={"text": "not a member"}) as res:
                self.assertIn(res.status, (403, 404))

    async def test_inbox_preview_order_and_scope(self):
        alice, bob, first = await self.group()
        self.assertIsNone(first["last"])
        second = (await self.api(alice, "/api/rooms", {"name": "项目进度"}))["selectedRoom"]
        await self.api(bob, self.messages, {"text": "Old"})
        await self.api(alice, f"/api/rooms/{second}/messages", {"text": "Private"})
        state = await self.api(alice, "/api/me")
        self.assertEqual([r["id"] for r in state["rooms"]], [second, first["id"]])
        msg = await self.api(bob, self.messages, {"text": "🪐" * 102, "ai": True})
        last = {"id": msg["id"], "time": msg["time"], "user": msg["user"],
                "text": "🪐" * 100, "ai": True, "file": None}
        self.assertEqual((await self.api(alice, "/api/me"))["rooms"][0]["last"], last)
        visible = (await self.api(bob, "/api/me"))["rooms"]
        self.assertEqual(len(visible), 1)
        self.assertNotIn("invite", visible[0])
        self.assertEqual(visible[0]["last"], last)

    async def test_profile_validation(self):
        alice = await self.account("Alice")
        base = {"displayName": "Rene\u0301e", "portrait": "art:0", "avatar": 8}
        pic = bytearray(base64.b64decode(Path(__file__).with_name("portrait.jpeg.b64").read_text()))
        pic[pic.index(b'\xff\xc0') + 6] = 129
        prefix = "data:image/jpeg;base64,"
        invalid = [
            {"displayName": "茶" * 25}, {"displayName": "\u200d"}, {"displayName": "a\u202eb"},
            {"displayName": "x\n"}, {"displayName": None}, {"avatar": True}, {"avatar": -1},
            {"portrait": "art:6"}, {"portrait": "https://example.test/1.jpg"},
            {"portrait": prefix + base64.b64encode(pic).decode()},
            {"portrait": prefix + base64.b64encode(PNG).decode()},
            {"portrait": prefix + base64.b64encode(bytes(32769)).decode()},
        ]
        async with self.browser().post("/api/profile", json=base) as res:
            self.assertEqual(res.status, 401)
        for wrong in invalid:
            async with alice.post("/api/profile", json={**base, **wrong}) as res:
                self.assertEqual(res.status, 400)
        async with alice.post("/api/profile", json={**base, "portrait": "a"*50000}) as res:
            self.assertEqual(res.status, 413)
        original = (await self.api(alice, "/api/me"))["user"]
        self.assertEqual((original["displayName"], original["portrait"], original["avatar"]), ("", "", None))
        preset = (await self.api(alice, "/api/profile", base))["user"]
        self.assertEqual(preset, {**original, **base, "displayName": "Renée"})
        signed_in = await self.account("Alice", action="login")
        self.assertEqual((await self.api(signed_in, "/api/me"))["user"], preset)

    async def test_profile_photo_visibility_and_replacement(self):
        alice, bob, _ = await self.group()
        peer = await self.socket(bob)
        guest = await self.account("Guest")
        photo = base64.b64decode(Path(__file__).with_name("portrait.jpeg.b64").read_text())
        marked = photo[:2] + b"\xff\xe1\x00\x06DEMO" + photo[2:]
        profile = {"displayName": "  " + "🍵"*24 + "  ", "avatar": 2,
                   "portrait": "data:image/jpeg;base64," + base64.b64encode(marked).decode()}
        state = await self.api(alice, "/api/profile", profile)
        self.assertNotIn("base64", str(state))
        url = state["user"]["portrait"]
        self.assertRegex(url, r'^/api/portraits/\d+/[0-9a-f]{32}\.jpg$')
        self.assertEqual(state["user"]["displayName"], "🍵"*24)
        self.assertEqual(await asyncio.wait_for(peer.receive_json(), 2), {"type": "rooms"})
        shared = await self.api(bob, "/api/me")
        self.assertEqual(shared["rooms"][0]["members"][0], state["user"])
        for member in (alice, bob):
            async with member.get(url) as res:
                self.assertEqual(res.status, 200)
                self.assertEqual(res.content_type, "image/jpeg")
                self.assertIn("no-store", res.headers["Cache-Control"])
                self.assertNotIn(b"DEMO", await res.read())
        self.assertEqual((await self.browser().get(url)).status, 401)
        self.assertEqual((await guest.get(url)).status, 404)
        keep = {"displayName": "夏", "avatar": 1, "portrait": url}
        async with bob.post("/api/profile", json=keep) as res:
            self.assertEqual(res.status, 409)
        self.assertEqual((await self.api(bob, "/api/me"))["user"], shared["user"])
        renamed = (await self.api(alice, "/api/profile", keep))["user"]
        self.assertEqual(renamed, {**state["user"], **keep})
        await self.api(bob, self.room+"/leave", {})
        self.assertEqual((await bob.get(url)).status, 404)
        cleared = {"displayName": "", "portrait": "", "avatar": 0}
        await self.api(alice, "/api/profile", cleared)
        self.assertEqual((await alice.get(url)).status, 404)
        async with alice.post("/api/profile", json=keep) as res:
            self.assertEqual(res.status, 409)
        self.assertEqual((await self.api(alice, "/api/me"))["user"], {**renamed, **cleared})

    async def test_avatar_is_per_account_and_shared_only_with_room_peers(self):
        alice, bob, _ = await self.group()
        guest = self.browser()
        async with guest.post("/api/avatar", json={"avatar": 1}) as res:
            self.assertEqual(res.status, 401)
        for invalid in (-1, 9, 2.5, True, "1", None):
            async with alice.post("/api/avatar", json={"avatar": invalid}) as res:
                self.assertEqual(res.status, 400)
        original = await self.api(bob, "/api/me")
        self.assertIsNone(original["user"]["avatar"])
        other = await self.socket(await self.account("Guest"))
        peer = await self.socket(bob)
        for index in (0, 8):
            update = await self.api(alice, "/api/avatar", {"avatar": index, "uid": original["user"]["id"]})
            self.assertEqual(update["user"]["avatar"], index)
            self.assertEqual(await asyncio.wait_for(peer.receive_json(), 2), {"type": "rooms"})
            state = await self.api(bob, "/api/me")
            self.assertEqual(state["user"], original["user"])
            self.assertEqual(state["rooms"][0]["members"], [update["user"], original["user"]])
        with self.assertRaises(TimeoutError):
            await asyncio.wait_for(other.receive_json(), 0.2)
        signed_in = await self.account("Alice", action="login")
        self.assertEqual((await self.api(signed_in, "/api/me"))["user"]["avatar"], 8)

    async def upload(self, client, name, raw, mime):
        form = aiohttp.FormData()
        form.add_field("nonce", uuid.uuid4().hex)
        form.add_field("text", "附件")
        form.add_field("file", raw, filename=name, content_type=mime)
        return (await self.api(client, self.messages, form=form))["file"]

    async def test_upload_download_and_video_seek(self):
        alice, bob, _ = await self.group()
        outsider = await self.account("Carol")
        for name, raw, mime in [
            ("photo.png", PNG, "image/png"),
            ("clip.mp4", MP4_HEADER, "video/mp4"),
            ("notes.txt", b"message attachment", "text/plain"),
        ]:
            with self.subTest(name=name):
                file = await self.upload(alice, name, raw, mime)
                self.assertEqual(file["size"], len(raw))
                self.assertEqual(file["name"], name)
                async with outsider.get(file["url"]) as res:
                    self.assertIn(res.status, (403, 404))
                async with bob.get(file["url"]) as res:
                    self.assertEqual(res.status, 200)
                    self.assertEqual(await res.read(), raw)
                    if mime == "text/plain":
                        self.assertIn("attachment", res.headers["Content-Disposition"])
                    else:
                        self.assertEqual(res.content_type, mime)
                async with bob.get(file["url"], headers={"Range": "bytes=2-5"}) as res:
                    self.assertEqual(res.status, 206)
                    self.assertEqual(await res.read(), raw[2:6])
        await self.api(bob, self.room + "/leave", {})
        async with bob.get(file["url"]) as res:
            self.assertIn(res.status, (403, 404))

    async def test_restart_preserves_membership_and_files(self):
        alice, bob, room = await self.group()
        file = await self.upload(bob, "preview.png", PNG, "image/png")
        await alice.close()
        await bob.close()
        await self.site.close()
        await self.start()
        returning = await self.account("Alice", action="login")
        state = await self.api(returning, "/api/me")
        self.assertEqual(state["rooms"][0]["id"], room["id"])
        self.assertEqual(state["rooms"][0]["last"]["file"], {"name": "preview.png", "mime": "image/png"})
        messages = (await self.api(returning, self.messages))["messages"]
        self.assertEqual(messages[0]["file"], file)
        async with returning.get(file["url"]) as res:
            self.assertEqual(await res.read(), PNG)
