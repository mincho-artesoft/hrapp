"""Extract the independent SES relay from the tested deploy.sh package."""
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED

source, target = map(Path, sys.argv[1:])
if source.resolve() == target.resolve():
    raise ValueError('Mail and API packages must be separate')
with ZipFile(source) as package, ZipFile(target, 'w', ZIP_DEFLATED) as mail:
    for entry in package.namelist():
        if entry.startswith(('dist/email/', 'dist/presentation/', 'dist/util/', 'node_modules/')) or entry == 'package.json':
            mail.writestr(entry, package.read(entry))
    if 'dist/email/mail-handler.js' not in mail.namelist():
        raise ValueError('Build the API package first')
