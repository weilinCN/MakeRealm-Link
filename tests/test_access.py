"""Private, synthetic loopback application flows. No real users or AI calls."""
import tempfile
import unittest

from aiohttp import ClientSession, CookieJar
from aiohttp.test_utils import TestServer

import server


class Admissions(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.site = TestServer(server.create_app(data=root.name))
        await self.site.start_server()
        self.addAsyncCleanup(self.site.close)
        self.owner = await self.login('Studio')
        self.user = await self.login('Guest')
        self.other = await self.login('Reader')
        async with self.owner.post('/api/rooms', json={'name': '造境工作室'}) as r:
            self.assertEqual(r.status, 200)
            self.invite = (await r.json())['rooms'][0]['invite']

    async def login(self, name):
        url = str(self.site.make_url('/')).rstrip('/')
        client = ClientSession(base_url=url, headers={'Origin': url}, cookie_jar=CookieJar(unsafe=True))
        self.addAsyncCleanup(client.close)
        async with client.post('/api/register', json={'username': name, 'password': 'Fixture-Only_756'}) as r:
            self.assertEqual(r.status, 200)
        return client

    async def api(self, client, op='board', payload=None, status=200):
        async with client.request('GET' if payload is None else 'POST', '/api/access/'+op, json=payload) as r:
            data = await r.json()
            self.assertEqual(r.status, status, data)
            self.assertNotIn(self.invite, str(data))
            return data

    async def test_invite_only_review_and_resubmission(self):
        owner, user, other = self.owner, self.user, self.other
        self.assertEqual((await self.api(user))['groups'], [])
        settings = dict(id=1, enabled=True, listed=False, description='详情')
        await self.api(user, 'settings', settings, 403)
        await self.api(owner, 'settings', dict(settings, description=self.invite), 400)
        code = (await self.api(owner, 'settings', settings))['code']
        await self.api(user, 'apply', dict(code=code, note='#join=sample'), 400)
        self.assertNotIn(code, str(await self.api(user)))
        await self.api(user, 'lookup', dict(id=1), 404)
        await self.api(user, 'apply', dict(id=1), 404)
        await self.api(user, 'apply', dict(code=code, note='想加入'))
        await self.api(user, 'apply', dict(code=code), 409)
        first = (await self.api(owner))['incoming'][0]['token']
        self.assertEqual((await self.api(owner,'summary'))['pending'], 1)
        await self.api(other, 'review', dict(token=first, accept=True), 409)
        await self.api(other, 'withdraw', dict(token=first), 409)
        await self.api(user, 'withdraw', dict(token=first))
        await self.api(user, 'apply', dict(code=code))
        second = (await self.api(user))['submitted'][0]['token']
        self.assertNotEqual(first, second)
        await self.api(owner, 'review', dict(token=first, accept=True), 409)
        await self.api(owner, 'review', dict(token=second, accept=False))
        self.assertEqual((await self.api(user))['submitted'][0]['status'], 'rejected')
        await self.api(user, 'seen', dict(token=second))
        self.assertEqual((await self.api(user, 'summary'))['pending'], 0)
        await self.api(owner, 'settings', dict(settings, listed=True, rotate=True))
        await self.api(user, 'lookup', dict(code=code), 404)
        self.assertEqual((await self.api(user, 'summary'))['groups'][0]['name'], '造境工作室')
        await self.api(user, 'apply', dict(id=1))
        token = (await self.api(owner))['incoming'][0]['token']
        await self.api(owner, 'review', dict(token=token, accept=True))
        self.assertEqual((await self.api(user))['submitted'][0]['status'], 'approved')
        async with user.get('/api/me') as r:
            rooms = (await r.json())['rooms']
            self.assertEqual([room['id'] for room in rooms], [1])
            self.assertNotIn('invite', rooms[0])
        async with user.post('/api/rooms/1/leave', json={}) as r:
            self.assertEqual(r.status, 200)
        await self.api(owner, 'review', dict(token=token, accept=True), 409)
        await self.api(user, 'apply', dict(id=1))
        await self.api(owner, 'settings', dict(settings, enabled=False))
        self.assertEqual((await self.api(user))['submitted'][0]['status'], 'closed')
        await self.api(owner, 'settings', dict(settings, listed=True))
        await self.api(other, 'apply', dict(id=1))
        async with owner.get('/api/me') as snapshot:
            self.invite = (await snapshot.json())['rooms'][0]['invite']
        async with other.post('/api/join', json={'invite': self.invite}) as r:
            self.assertEqual(r.status, 200)
        self.assertFalse((await self.api(owner))['incoming'])
        await self.api(user, 'apply', dict(id=1))
        async with owner.post('/api/rooms/1/leave', json={}) as r:
            self.assertEqual(r.status, 200)
        self.assertEqual((await self.api(user))['submitted'][0]['status'], 'closed')
        self.assertFalse((await self.api(user, 'summary'))['groups'])


if __name__ == '__main__':
    unittest.main()
