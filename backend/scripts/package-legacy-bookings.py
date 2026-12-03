"""Keep the deployed booking-link handler for clients using its original URLs.

Run on a fresh deployment package with the previous production ZIP as input.
The normal release compatibility and health checks still run on the result.
"""
import json
from pathlib import Path
import sys
import zipfile

previous, package, output = map(Path, sys.argv[1:])
with zipfile.ZipFile(previous) as old, zipfile.ZipFile(package) as new:
    if json.loads(old.read('package.json'))['dependencies'] != json.loads(new.read('package.json'))['dependencies']:
        raise RuntimeError('Check legacy dependencies before upgrading')
    prefix = 'legacy/' if 'legacy/lambda.js' in old.namelist() else 'dist/'
    if prefix+'booking/slot-engine.js' not in old.namelist():
        raise RuntimeError('Previous package has no legacy booking handler')
    with zipfile.ZipFile(output,'x',compression=zipfile.ZIP_DEFLATED) as out:
        for item in new.infolist():
            if item.filename == 'dist/lambda.js':
                out.writestr('dist/current.js',new.read(item))
            else:
                out.writestr(item,new.read(item))
        for item in old.infolist():
            if item.filename.startswith(prefix) and not item.is_dir():
                out.writestr('legacy/'+item.filename[len(prefix):],old.read(item))
        out.writestr('dist/lambda.js',r"""
'use strict';
exports.handler = (event, context, callback) => {
  const path = event.requestContext?.http?.path || event.rawPath || event.path || '';
  const legacy = /^\/(?:book|booking|manage|guest\/bookings|admin\/hosts)(?:\/|$)/.test(path);
  const handler = legacy ? require('../legacy/lambda') : require('./current');
  return handler.handler(event,context,callback);
};
""")
