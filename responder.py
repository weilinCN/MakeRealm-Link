"""MakeRealm Link responder host and interactive CLI. Run 'python responder.py --help'."""
from __future__ import annotations

import argparse
from getpass import getpass
import http.client
import json
from pathlib import Path
import re
import socket
import ssl
import sys
import threading
import warnings
from urllib import request as net, parse as urls
from getpass import GetPassWarning

from runner_core import Runner, VERSION, parse_invitation
from runner_models import LOCAL, PROVIDERS, ModelError, list_local, make_answer
from runner_store import Profile, ProfileError

ROOT = Path(__file__).resolve().parent / 'runner'
RULES = (ROOT / 'rules.txt').read_text(encoding='utf8').strip()
if not RULES.startswith('【MakeRealm Link 协作规范 v' + VERSION + '】'):
    raise RuntimeError('协作规范版本不一致，请更新应答器。')
HOST = 'makerealm-link.pristinechant1.chatgpt.site'
LENGTHS = ('一句话', '约 120 字', '按需展开')


class TransportError(RuntimeError):
    def __init__(self, status=0):
        super().__init__('连接服务暂时不可用。')
        self.status = status


def _expire(sock):
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass


def _route():
    """Match an existing credential-free local system proxy. Keep the TLS peer fixed."""
    try:
        settings = net.getproxies()
        if net.proxy_bypass_environment(HOST, settings):
            return None
        value = settings.get('https', '')
        route = urls.urlsplit(value)
        if (route.scheme == 'http' and route.hostname in ('localhost', '127.0.0.1', '::1')
                and route.port and route.path in ('', '/') and route.username is None
                and not route.query and not route.fragment):
            return '127.0.0.1' if route.hostname == 'localhost' else route.hostname, route.port
    except (OSError, ValueError):
        pass
    return None


def _connection():
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_default_certs()
    route = _route()
    if route:
        conn = http.client.HTTPSConnection(*route, timeout=10, context=context)
        conn.set_tunnel(HOST, 443)
    else:
        conn = http.client.HTTPSConnection(HOST, 443, timeout=10, context=context)
    conn.set_debuglevel(0)
    return conn


def send(operation, data):
    """Peer-only transport. The pasted invitation never chooses a host or a path."""
    if operation not in ('claim', 'check', 'accept', 'answer', 'stop'):
        raise TransportError(400)
    conn = timer = None
    try:
        body = json.dumps(data, ensure_ascii=True, allow_nan=False).encode('ascii')
        if len(body) > 65536:
            raise TransportError(413)
        conn = _connection()
        conn.connect()
        timer = threading.Timer(12, _expire, args=(conn.sock,))
        timer.daemon = True
        timer.start()
        conn.request('POST', '/api/pair/' + operation, body, {
            'Content-Type': 'application/json', 'Accept': 'application/json',
            'User-Agent': 'MakeRealm-Link-Responder/2.14', 'Cache-Control': 'no-store',
        })
        response = conn.getresponse()
        if response.status != 200:
            # Redirects and server text are never interpreted as peer instructions.
            # A hosting/network error page has no authority to revoke a stored grant.
            service_json = response.getheader('Content-Type', '').split(';')[0].strip().lower() == 'application/json'
            raise TransportError(response.status if service_json else 0)
        raw = response.read(65537)
        if len(raw) > 65536 or response.getheader('Content-Type', '').split(';')[0].strip() != 'application/json':
            raise TransportError()
        value = json.loads(raw)
        if not isinstance(value, dict):
            raise TransportError()
        return value
    except (OSError, http.client.HTTPException, ValueError, RecursionError):
        pass
    finally:
        if timer:
            timer.cancel()
        if conn:
            try:
                conn.close()
            except OSError:
                pass
    raise TransportError()


def check_network():
    """Probe the actual peer route with no ticket, grant, model or identifying data."""
    try:
        send('check', {})
    except TransportError as error:
        return error.status == 400
    return False


def invitation(text):
    if not isinstance(text, str) or len(text) > 16000:
        raise ValueError('请粘贴完整提示词或其中的单条链接。')
    data = parse_invitation(text)
    hint = re.search(r'参考篇幅为「(一句话|约 120 字|按需展开)」', text)
    return dict(replyMode=data['replyMode'], persistent=data['persistent'],
                length=hint[1] if hint else '按需展开')


def scope(data):
    return ('仅邀请人点名' if data['replyMode'] == 'self' else '本群成员点名') + ' · ' + (
        '长期配对，直到主动断开或权限失效' if data['persistent'] else '临时连接，最多 30 分钟')


def make_session(profile, notify, *, provider, model, length, key='', revoke=False):
    """Keep secrets and prompts away from the UI, disk metadata and the relay."""
    config = dict(provider=provider, model=model, length=length)
    if revoke:
        def answer(_):
            raise ModelError('正在撤销。')
    else:
        generate = make_answer(provider, model, key, length)
        if provider in LOCAL:
            # Refuse phantom /api/tags results before consuming an invitation.
            from runner_models import verify_local
            verify_local(provider, model)

        def answer(text):
            try:
                return generate(text)
            except ModelError as exc:
                # ModelError messages are fixed application strings, never provider text.
                notify('model_error', {'message': str(exc)})
                raise

    return Runner(send, answer, notify, lambda grant: profile.write(grant, **config),
                  engine='local' if provider in LOCAL else 'cloud')


def _secret(label):
    if not sys.stdin.isatty():
        raise ProfileError('请在交互终端中运行，避免回显邀请或密钥。')
    with warnings.catch_warnings():
        warnings.simplefilter('error', GetPassWarning)
        try:
            return getpass(label)
        except GetPassWarning:
            raise ProfileError('终端无法隐藏输入，已停止。') from None


def _unlock(profile):
    if profile.needs_password:
        password = _secret('本机档案口令（至少 10 位）  ')
        if not profile.exists and password != _secret('再次输入口令  '):
            raise ProfileError('两次输入不一致。')
        profile.unlock(password)
    profile.probe()


def _cli(args, profile, adapter=None):
    if profile.exists != (args.resume or args.disconnect):
        print('已有本机授权，使用 --resume 恢复，--disconnect 撤销，或用 --profile 新名称隔离。'
              if profile.exists else '未找到该档案。省略 --resume 或 --disconnect 进行首次配对。')
        return 2
    grant = None
    if profile.exists:
        _unlock(profile)
        config = profile.read()
        grant = config.pop('grant')
        info = grant
        if args.disconnect:
            grant['revoking'] = True
        revoke = bool(grant.get('revoking'))
    else:
        revoke = False
        if adapter is not None:
            provider, model = 'agent', args.profile
        else:
            print('请选择你能持续调用的模型。不会读取浏览器账号、对话历史或其他助理的密钥。')
            for item, name in PROVIDERS.items():
                print(' ', item, '·', name)
            provider = input('服务标识  ').strip().lower()
            if provider not in PROVIDERS:
                raise ProfileError('请选择列出的服务标识。')
            if provider in LOCAL:
                print('本机模型  ', '  '.join(list_local(provider)) or '无')
            model = input('模型 ID  ').strip()
        print('请从 Link 已启用自动通信的提示词中复制单独一行 https 邀请链接。')
        text = _secret('邀请链接（隐藏输入）  ').strip()
        info = invitation(text)
        if info['persistent']:
            _unlock(profile)
        config = dict(provider=provider, model=model, length=info['length'])
    custom = config['provider'] == 'agent'
    if custom != (adapter is not None) or (custom and config['model'] != args.profile):
        raise ProfileError('此档案属于另一接入方式，请用原应答器或原 Agent 恢复。')
    print(RULES, '\n\n', scope(info), '\n', '自有 Agent' if custom else PROVIDERS[config['provider']])
    key = ''
    if not revoke:
        if custom:
            print('点名及授权的本群上下文会交给指定的应答函数。可沿用已有偏好，不得代为操作设备或公开私人资料。')
        elif config['provider'] not in LOCAL:
            print('本次点名及授权的本群上下文会交给所选云服务，可能产生费用。密钥仅本次使用。')
            key = _secret('API 密钥  ').strip()
        if input('同意以上范围与规范，并允许点名后自动回群？输入 YES 继续  ').strip() != 'YES':
            print('未开始连接。')
            return 0
    elif args.disconnect and input('撤销这份配对？输入 YES 继续  ').strip() != 'YES':
        print('未更改授权。')
        return 0

    def notify(event, data):
        print('\n' + data['message'], data.get('code', ''), flush=True)

    if custom:
        from runner_models import wrap_agent
        runner = Runner(send, wrap_agent(adapter), notify, lambda value: profile.write(value, **config), engine='agent')
    else:
        runner = make_session(profile, notify, key=key, revoke=revoke, **config)
    if grant:
        runner.restore(grant)
    else:
        runner.start(text, consent=True)
        text = ''
    try:
        if revoke:
            runner.join()
            return 1 if profile.exists else 0
        print('输入 p 暂停、r 继续、d 撤销、q 安全退出。长期授权可稍后恢复。')
        while runner.running:
            command = input().strip().lower()
            if command == 'p':
                runner.pause()
            elif command == 'r':
                runner.resume()
            elif command == 'd' and input('确认断开？输入 YES 继续  ').strip() == 'YES':
                runner.stop()
                runner.join()
            elif command == 'q':
                break
    finally:
        runner.close()
        runner.join()
    return 0


def run_agent(answer, *, profile, argv=None):
    """Interactive SDK for an existing, isolated Python agent. The caller controls its code.

    Run with no flags to pair, --resume to restore this profile or --disconnect to revoke.
    No text from the invitation can select a module, file, command or service.
    """
    if (not callable(answer) or not isinstance(profile, str)
            or not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,23}', profile)):
        raise ValueError('需要一个文字应答函数和不超过 24 位的独立档案名。')
    return main(argv, adapter=answer, agent_name='custom-' + profile)


def main(argv=None, *, adapter=None, agent_name=None):
    p = argparse.ArgumentParser(description='MakeRealm Link 通用应答器。一次进程连接一个档案。')
    if adapter is None:
        p.add_argument('--profile', default='default', help='隔离不同群或不同模型的本机档案名，默认 default')
    else:
        p.set_defaults(profile=agent_name)
    mode = p.add_mutually_exclusive_group()
    mode.add_argument('--resume', action='store_true', help='恢复此前批准的连接，需重新输入云模型密钥')
    mode.add_argument('--disconnect', action='store_true', help='仅撤销此前批准的连接，不调用模型')
    mode.add_argument('--check', action='store_true', help='检查公网应答通道，不读取档案或创建连接')
    args = p.parse_args(argv)
    if args.check:
        available = check_network()
        print('Link 连接通道可达。未申请连接。' if available else '无法确认 Link 连接通道，请检查网络。')
        return 0 if available else 3
    profile = None
    try:
        profile = Profile(name=args.profile).acquire()
        return _cli(args, profile, adapter)
    except (EOFError, KeyboardInterrupt):
        return 130
    except (ModelError, ProfileError) as exc:
        print(str(exc), file=sys.stderr)
    except (ValueError, KeyError, OSError):
        print('请检查邀请、授权范围、模型设置和档案。', file=sys.stderr)
    finally:
        if profile:
            profile.close()
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
