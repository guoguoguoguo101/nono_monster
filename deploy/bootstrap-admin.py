"""Run interactively on the host; only the JSON payload is written to the pipe."""
import getpass
import json
import sys

sys.stderr.write('管理员账号: ')
username = input().strip()
sys.stderr.write('昵称: ')
name = input().strip()
password = getpass.getpass('管理员密码（至少 8 位，不回显）: ')
confirmation = getpass.getpass('再次输入密码: ')
if password != confirmation or len(password) < 8:
    raise SystemExit('两次密码不一致，或密码不足 8 位。')
print(json.dumps({'username': username, 'name': name, 'password': password}))
