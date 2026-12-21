"""Integration checks using real loopback HTTP, cookies, WebSockets and disk.

From the repository root: python -m unittest discover -s tests -v
No user accounts, network services, or API keys are needed.
"""
import asyncio
import base64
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
