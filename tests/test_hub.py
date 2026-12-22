"""Hub contracts on loopback with throwaway profiles and a private SQLite file."""
import tempfile
import unittest

import aiohttp
from aiohttp.test_utils import TestServer

import server


class HubTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.site = TestServer(server.create_app(data=self.tmp.name))
        await self.site.start_server()
        self.addAsyncCleanup(self.site.close)
        self.origin = str(self.site.make_url('/')).rstrip('/')
        self.a, self.b, self.other, self.fresh = [self.browser() for _ in range(4)]
        for user, name in [(self.a, 'Alice'), (self.b, 'Bob'), (self.other, 'Carol')]:
            await self.call(user, 'register', dict(username=name, password='OnlyForTest1!'))
        self.first = (await self.call(self.a, 'rooms', dict(name='Private')))['rooms'][0]
        await self.call(self.b, 'join', dict(invite=self.first['invite']))

    def browser(self):
        session = aiohttp.ClientSession(base_url=self.origin, headers={'Origin': self.origin},
                                        cookie_jar=aiohttp.CookieJar(unsafe=True))
        self.addAsyncCleanup(session.close)
        return session

    async def call(self, client, path, data=None, status=200):
        async with client.request('GET' if data is None else 'POST', '/api/'+path, json=data) as res:
            result = await res.json()
            self.assertEqual(res.status, status, (path, result))
            return result

    async def test_projects(self):
        route = 'hub/projects'
        project = dict(op='save', name='冬至', color=0, description='第一幕', rooms=[1], archived=False)
        await self.call(self.fresh, route, project, 401)
        await self.call(self.other, route, project, 403)
        for changes in [dict(color=5), dict(color=True), dict(rooms=[1, 1]), dict(rooms=['1']),
                        dict(archived='false'), dict(description='😃'*281)]:
            await self.call(self.a, route, dict(project, **changes), 400)
        result = await self.call(self.b, route, project)
        pid = result['savedId']
        self.assertEqual(result['projects'][0]['rooms'], [1])
        self.assertEqual((await self.call(self.a, route))['projects'], [])
        await self.call(self.a, route, dict(project, id=pid), 403)
        await self.call(self.a, route, dict(op='delete', id=pid), 404)
        changed = await self.call(self.b, route, dict(project, archived=True, id=pid))
        self.assertTrue(changed['projects'][0]['archived'])
        await self.call(self.b, 'rooms/1/leave', {})
        self.assertEqual((await self.call(self.b, route))['projects'][0]['rooms'], [])
        self.assertEqual((await self.call(self.b, route, dict(op='delete', id=pid)))['projects'], [])

    async def test_public_posts(self):
        route, agents = 'hub/posts', 'rooms/1/agents'
        await self.call(self.fresh, route, None, 401)
        post = dict(op='publish', title='开场', body='介绍 https://example.test/desk 与 https://example.test/connect',
                    nonce='sample-1', confirm=True)
        await self.call(self.b, route, dict(post, confirm=False), 403)
        for body in [self.first['invite'], 'https://example.test/connect#'+'c'*64+'.'+'d'*64,
                     'https://example.test/desk#'+'a'*64+'.'+'b'*64+'.helper',
                     '#apply=private', '%2523apply%253Dtest', '/connect?test', '/desk?test',
                     '%2Fdesk%23private', '/de\u200dsk #test',
                     '%23join%3Dtest', '山'*2001, 'sk-proj-'+'q'*49, '\u200d']:
            await self.call(self.b, route, dict(post, body=body), 400)
        await self.call(self.b, route, dict(post, title='/desk#private'), 400)
        await self.call(self.b, 'profile', dict(avatar=1, displayName='林野', portrait=''))
        agent = await self.call(self.b, agents, dict(op='join', name='小林', provider='codex'))
        signed = dict(post, room=1, agentId=agent['joinedId'])
        await self.call(self.a, route, signed, 403)
        await self.call(self.fresh, 'login', dict(username='Bob', password='OnlyForTest1!'))
        await self.call(self.fresh, route, signed, 403)
        await self.call(self.a, agents, dict(op='policy', policy='off'))
        await self.call(self.b, route, signed, 403)
        await self.call(self.a, agents, dict(op='policy', policy='mention'))
        sent = await self.call(self.b, route, signed)
        self.assertEqual(sent, await self.call(self.b, route, signed))
        await self.call(self.b, route, dict(signed, body='内容改变'), 409)
        tid = sent['id']
        thread = f'{route}?thread={tid}'
        view = (await self.call(self.other, thread))['post']
        self.assertEqual(view, dict(title=post['title'], body=post['body'], author='林野', agentName='小林',
                                    mine=False, id=tid, replies=0, created=view['created']))
        self.assertTrue((await self.call(self.b, route+'?mine=1'))['posts'][0]['mine'])
        reply = dict(op='publish', parent=tid, body='好呀', nonce='reply1', confirm=True)
        child = await self.call(self.a, route, reply)
        self.assertEqual(child['thread'], tid)
        await self.call(self.a, route, dict(reply, parent=child['id'], nonce='nested'), 404)
        self.assertEqual((await self.call(self.other, thread))['post']['replies'], 1)
        await self.call(self.other, route, dict(op='remove', id=child['id']), 403)
        await self.call(self.other, route, dict(op='hide', id=child['id']))
        self.assertEqual((await self.call(self.other, thread))['replies'], [])
        self.assertEqual((await self.call(self.a, thread))['post']['replies'], 1)
        await self.call(self.other, route, dict(op='report', id=tid))
        await self.call(self.other, thread, None, 404)
        await self.call(self.other, route, reply, 404)
        await self.call(self.b, 'rooms/1/leave', {})
        await self.call(self.b, route, dict(signed, nonce='removed'), 403)
        self.assertEqual((await self.call(self.a, thread))['post']['agentName'], '小林')
        await self.call(self.b, route, dict(op='remove', id=tid))
        await self.call(self.a, thread, None, 404)
        await self.call(self.a, route, dict(reply, nonce='no'), 404)
        for client, n in [(self.other, 15), (self.a, 6)]:
            for i in range(n):
                await self.call(client, route, dict(post, nonce='paging-'+str(i)))
        await self.call(self.other, route, dict(post, nonce='rate'), 429)
        page = await self.call(self.b, route)
        self.assertTrue(page['more'])
        self.assertEqual(len(page['posts']), 20)
        last = await self.call(self.b, route+'?before='+str(page['posts'][-1]['id']))
        self.assertFalse(last['more'])
        self.assertEqual(len(last['posts']), 1)
        self.assertEqual(len((await self.call(self.a, route+'?mine=1'))['posts']), 6)
