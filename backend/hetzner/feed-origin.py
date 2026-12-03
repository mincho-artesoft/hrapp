"""Run on the storage host as root. Keep the private origin header on the host."""
from pathlib import Path
import json
import os
import re

base = Path('/etc/cloud-calendars-storage')
token = json.loads((base/'config.json').read_text())['originToken']
if not re.fullmatch(r'[A-Za-z0-9_=-]{32,}',token):
    raise ValueError('Unexpected origin token format')
os.umask(0o077)
target = base/'feed-origin.conf'
target.write_text(f'proxy_set_header X-Calendar-Origin "{token}";\n')
target.chmod(0o600)
