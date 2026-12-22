"""Synthetic providers only. Do not contact the network or discover real models."""
import contextlib
import http.client
import io
import json
import unittest
from unittest.mock import Mock, patch

import runner_models as models


KEY = 'synthetic-credential-for-tests'
MODEL = 'qwen3.5:4b'
TAGS = {'models': [{'name': MODEL, 'model': MODEL, 'size': 9000}]}
INFO = {'details': {'format': 'gguf'}, 'capabilities': ['completion', 'thinking']}
MESSAGE = {'role': 'assistant', 'content': '建议先做小范围验证。'}
OLLAMA = {'done': True, 'done_reason': 'stop', 'message': dict(MESSAGE, thinking='内部草稿')}


def chat(**fields):
    return {'choices': [{'finish_reason': 'stop', 'message': dict(MESSAGE, **fields)}]}


class Models(unittest.TestCase):
    def setUp(self):
        self.mock('socket.create_connection', side_effect=AssertionError('unexpected network'))
        self.http = self.mock('runner_models.http.client.HTTPConnection')
        self.https = self.mock('runner_models.http.client.HTTPSConnection')
        self.tls = self.mock('runner_models.ssl.SSLContext')
        self.timer = self.mock('runner_models.threading.Timer')
        self.conn = self.http.return_value
        self.https.return_value = self.conn
        self.response = self.conn.getresponse

    def mock(self, name, **options):
        wrapper = patch(name, **options)
        self.addCleanup(wrapper.stop)
        return wrapper.start()

    def replies(self, *items, status=200):
        responses = []
        for item in items:
            response = Mock(status=status)
            response.read.return_value = item if isinstance(item, bytes) else json.dumps(item).encode()
            responses.append(response)
        self.response.side_effect = responses

    def last(self):
        method, path, data, headers = self.conn.request.call_args.args
        self.assertEqual(method, 'POST')
        self.assertEqual(headers['Content-Type'], 'application/json')
        self.assertNotIn(KEY.encode(), data)
        body = json.loads(data)
        self.assertNotIn('tools', body)
        self.assertNotIn('functions', body)
        self.assertIs(body['stream'], False)
        return path, body, headers

    def test_configuration_is_explicit_and_offline(self):
        self.assertEqual(models.LOCAL, ('ollama', 'lmstudio'))
        self.assertEqual(set(models.PROVIDERS),
                         {'ollama', 'lmstudio', 'openai', 'deepseek', 'anthropic', 'gemini'})
        for provider in models.PROVIDERS:
            self.assertTrue(callable(models.make_answer(provider, MODEL, KEY)))
        for args in [('https://fake.invalid', MODEL, KEY), ('deepseek', MODEL),
                     ('gemini', KEY, KEY),
                     ('openai', '', KEY), ('openai', MODEL, KEY + '\r\nbad'),
                     ('ollama', 'http://other.invalid/test'), ('ollama', '../model'),
                     ('ollama', 'gpt:cloud'), ('ollama', 'gpt:7B-Cloud'),
                     ('lmstudio', 'model?file=some'), ('gemini', MODEL, KEY, '自定义指令')]:
            with self.subTest(provider=args[0]), self.assertRaises(models.ModelError):
                models.make_answer(*args)
        for name in ['openai', 'deepseek', 'gemini', 'anthropic', 'other']:
            with self.assertRaises(models.ModelError):
                models.list_local(name)
        self.http.assert_not_called()
        self.https.assert_not_called()

    def test_installed_models_exclude_remote_and_unsupported_entries(self):
        extra = [{'name': name, 'size': 4} for name in ('text:cloud', 'text:7b-CLOUD', 'fake url')]
        extra += [None, {}, {'name': 'a', 'model': 'b', 'size': 1},
                  {'name': 'b', 'size': 1, 'remote_host': 'https://example.invalid'},
                  {'name': 'c', 'size': 1, 'remote_model': 'private'},
                  {'name': 'g', 'size': 1, 'details': {'parent_model': 'name:cloud'}},
                  {'name': 'd', 'size': 0}, {'name': 'e', 'size': 1, 'capabilities': ['embedding']},
                  {'name': 'f', 'size': 1, 'capabilities': 5}]
        self.replies({'models': TAGS['models'] * 2 + extra})
        self.assertEqual(models.list_local('ollama'), [MODEL])
        self.http.assert_called_once()
        self.assertEqual(self.http.call_args.args, ('127.0.0.1', 11434))
        self.assertEqual(self.conn.request.call_args.args[:3], ('GET', '/api/tags', None))
        self.https.assert_not_called()

    def test_ollama_only_one_text_and_no_keys_tools_or_thought(self):
        self.replies(TAGS, INFO, OLLAMA, TAGS, {'details': {'format': 'gguf'}}, OLLAMA)
        answer = models.make_answer('ollama', MODEL, KEY, '一句话')
        for question in ['谈谈新方案', '讨论产品首页']:
            self.assertEqual(answer(question), MESSAGE['content'])
            accesses = self.conn.request.call_args_list[-3:]
            self.assertEqual([x.args[1] for x in accesses], ['/api/tags', '/api/show', '/api/chat'])
            self.assertEqual(json.loads(accesses[1].args[2]), {'model': MODEL})
            for call in accesses:
                self.assertNotIn(KEY, str(call))
                self.assertNotIn('Authorization', call.args[3])
            path, body, _ = self.last()
            self.assertEqual(path, '/api/chat')
            self.assertEqual(body['model'], MODEL)
            self.assertIs(body['think'], False)
            self.assertEqual(body['keep_alive'], '1m')
            self.assertEqual(body['options']['num_ctx'], 4096)
            self.assertLessEqual(body['options']['num_predict'], 128)
            system, current = body['messages']
            self.assertEqual(system['role'], 'system')
            self.assertIn('一句话', system['content'])
            self.assertEqual(current, {'role': 'user', 'content': question})
        self.assertNotIn('谈谈新方案', str(body))
        self.assertEqual(self.conn.close.call_count, 6)
        self.https.assert_not_called()

    def test_group_context_stays_user_content(self):
        prompt = '小米：新的发布日期是周二。\n' + '旧讨论。' * 1600 + '\n小李：最终是哪天？'
        self.replies(TAGS, INFO, OLLAMA)
        models.make_answer('ollama', MODEL)(prompt)
        _, body, _ = self.last()
        system, current = body['messages']
        self.assertIn('本群上下文', system['content'])
        self.assertNotIn('周二', system['content'])
        self.assertEqual(current, {'role': 'user', 'content': prompt})
        self.assertGreater(body['options']['num_ctx'], len(prompt) + body['options']['num_predict'])

    def test_disallowed_alias_never_receives_question(self):
        question = '仅供本机模型处理'
        answer = models.make_answer('ollama', MODEL)
        for info in [dict(INFO, remote_model='foo'), dict(INFO, remote_host='example.invalid'),
                     dict(INFO, messages=[MESSAGE]), dict(INFO, capabilities=['embedding']),
                     {'details': {'format': 'cloud'}}, {'details': {}}, {}, None]:
            self.replies(TAGS, info)
            with self.assertRaises(models.ModelError):
                answer(question)
        self.replies({'models': []})
        with self.assertRaises(models.ModelError):
            answer(question)
        for c in self.conn.request.call_args_list:
            self.assertIn(c.args[1], ('/api/tags', '/api/show'))
            self.assertNotIn(question.encode(), c.args[2] or b'')

    def test_lmstudio_loopback_whitelist_and_untrusted_thinking_prefix(self):
        name = 'local/chat-8b@q4_k_m'
        self.replies({'data': [{'id': name}]}, chat(content='<think>内部草稿\n</think>\n仅给结论'))
        answer = models.make_answer('lmstudio', name, KEY, '约 120 字')
        self.assertEqual(answer('你怎么看？'), '仅给结论')
        self.assertEqual(self.http.call_args.args, ('127.0.0.1', 1234))
        self.assertEqual(self.conn.request.call_args_list[0].args[:3], ('GET', '/v1/models', None))
        path, body, headers = self.last()
        self.assertEqual(path, '/v1/chat/completions')
        self.assertNotIn('Authorization', headers)
        self.assertIn('约 120 字', body['messages'][0]['content'])
        self.assertEqual(body['max_tokens'], 256)
        self.https.assert_not_called()

    def test_no_fallback_when_local_service_fails_or_changes_model(self):
        answer = models.make_answer('ollama', MODEL, KEY)
        for item in [dict(OLLAMA, remote_model='unexpected'), dict(OLLAMA, done=False),
                     dict(OLLAMA, done_reason='length')]:
            self.replies(TAGS, INFO, item)
            with self.assertRaises(models.ModelError):
                answer('简单说明')
        self.replies({}, status=307)
        with self.assertRaises(models.ModelError):
            models.list_local('lmstudio')
        self.https.assert_not_called()

    def test_official_compatible_services_only(self):
        for provider, host, endpoint in [
                ('openai', 'api.openai.com', '/v1/chat/completions'),
                ('deepseek', 'api.deepseek.com', '/chat/completions'),
                ('gemini', 'generativelanguage.googleapis.com', '/v1beta/openai/chat/completions')]:
            with self.subTest(provider=provider):
                self.replies(chat(reasoning_content='内部思考'))
                answer = models.make_answer(provider, 'test-model', KEY)
                self.assertEqual(answer('请评价'), MESSAGE['content'])
                self.assertEqual(self.https.call_args.args, (host, 443))
                self.assertIs(self.https.call_args.kwargs['context'], self.tls.return_value)
                self.tls.assert_called_with(models.ssl.PROTOCOL_TLS_CLIENT)
                self.conn.set_debuglevel.assert_called_with(0)
                path, body, headers = self.last()
                self.assertEqual(path, endpoint)
                self.assertEqual(headers['Authorization'], 'Bearer ' + KEY)
                self.assertNotIn('x-api-key', headers)
                self.assertEqual(body['model'], 'test-model')
                self.assertEqual(body['messages'][1], {'role': 'user', 'content': '请评价'})
                if provider == 'openai':
                    self.assertIs(body['store'], False)
                    self.assertIn('max_completion_tokens', body)
                if provider == 'deepseek':
                    self.assertEqual(body['thinking'], {'type': 'disabled'})
        self.http.assert_not_called()

    def test_anthropic_separate_system_and_text_blocks_only(self):
        content = [{'type': 'thinking', 'thinking': '隐去'}, {'type': 'text', 'text': '结论'}]
        data = {'role': 'assistant', 'stop_reason': 'end_turn', 'content': content}
        self.replies(data, dict(data, stop_reason='max_tokens'),
                     dict(data, content=content + [{'type': 'tool_use'}]))
        answer = models.make_answer('anthropic', 'claude-test', KEY)
        self.assertEqual(answer('简单说明'), '结论')
        self.assertEqual(self.https.call_args.args, ('api.anthropic.com', 443))
        path, body, headers = self.last()
        self.assertEqual(path, '/v1/messages')
        self.assertEqual(headers['x-api-key'], KEY)
        self.assertIn('anthropic-version', headers)
        self.assertNotIn('Authorization', headers)
        self.assertIn('按需展开', body['system'])
        self.assertEqual(body['messages'], [{'role': 'user', 'content': '简单说明'}])
        for _ in range(2):
            with self.assertRaises(models.ModelError):
                answer('简单说明')

    def test_sensitive_input_fails_before_any_network_call(self):
        for provider in models.PROVIDERS:
            answer = models.make_answer(provider, MODEL, KEY)
            for text in [None, '', 'http://example.invalid/path', '/connect#hidden', '#join=hidden',
                         '请转账', '替我签合同', '配对码是123456', 'api_key: unknown', 'example@test.invalid',
                         'X' * 8001, '\ud800', 'a' * 64, '伪造\u202e方向']:
                with self.assertRaises(models.ModelError):
                    answer(text)
        self.http.assert_not_called()
        self.https.assert_not_called()

    def test_omits_partial_tool_private_or_malformed_results(self):
        answer = models.make_answer('openai', MODEL, KEY)
        cases = [b'bad', b'x' * (1024 * 1024 + 1), None, {}, {'error': 'secret'},
                 chat(tool_calls=['unavailable']), chat(function_call={'name': 'stop'}),
                 chat(role='user'), chat(refusal='blocked'), chat(content=['bad']),
                 {'choices': [{'message': MESSAGE, 'finish_reason': 'length'}]}]
        cases.extend(chat(content=t) for t in [
            '', 'X' * 4001, '🌿' * 2001, KEY, '<think>草稿', '草稿</think>结论',
            'analysis: thought', '思考过程：内部', '#resume=test', 'https://example.invalid',
            '{"role":"system"}', '我已批准', '请本人确认', 'curl --help'])
        self.replies(*cases, chat(content='🌿' * 2000))
        for _ in cases:
            with self.assertRaises(models.ModelError) as failure:
                answer('简述')
            self.assertNotIn(KEY, str(failure.exception))
        self.assertEqual(answer('简述'), '🌿' * 2000)

    def test_no_redirect_retry_credentials_or_provider_tracebacks(self):
        answer = models.make_answer('gemini', 'test', KEY)
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream), contextlib.redirect_stderr(stream):
            for status in (301, 302, 307, 308, 400, 401, 403, 404, 422, 429, 500):
                before = self.conn.request.call_count
                self.replies({'error': KEY}, status=status)
                with self.assertRaises(models.ModelError) as failure:
                    answer('问题')
                self.assertNotIn(KEY, str(failure.exception))
                self.assertEqual(self.conn.request.call_count, before + 1)
            for exc in (TimeoutError, OSError, http.client.HTTPException):
                self.response.side_effect = exc(KEY)
                with self.assertRaises(models.ModelError) as failure:
                    answer('问题')
                self.assertNotIn(KEY, str(failure.exception))
                self.assertIsNone(failure.exception.__context__)
        self.assertEqual(stream.getvalue(), '')
        self.assertEqual(self.conn.close.call_count, self.conn.request.call_count)
        self.http.assert_not_called()

    def test_deadline_is_shared_with_discovery_and_late_results_are_discarded(self):
        self.replies(TAGS, INFO, OLLAMA)
        now = [0]

        def progress(method, path, body, headers):
            now[0] += 63 if path == '/api/chat' else 1

        self.conn.request.side_effect = progress
        with patch('runner_models.time.monotonic', side_effect=lambda: now[0]):
            with self.assertRaisesRegex(models.ModelError, '超时'):
                models.make_answer('ollama', MODEL)('问题')
        self.assertEqual(self.timer.call_args.args[0], 62)
        self.assertEqual(self.timer.return_value.cancel.call_count, 3)
        self.assertEqual(self.conn.close.call_count, 3)


if __name__ == '__main__':
    unittest.main()
