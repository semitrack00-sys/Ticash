#!/usr/bin/env python3
"""Verify Android release signatures and record public build provenance."""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess


def run(command):
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        # Tool output can contain local signing configuration; keep failures terse.
        raise ValueError(f'{Path(command[0]).name} verification failed')
    return result.stdout


def certificate_digest(pem, label):
    certificates = re.findall(
        r'-----BEGIN CERTIFICATE-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END CERTIFICATE-----',
        pem,
    )
    if len(certificates) != 1:
        raise ValueError(f'{label}: expected exactly one signing certificate')
    try:
        der = base64.b64decode(''.join(certificates[0].split()), validate=True)
    except ValueError as exc:
        raise ValueError(f'{label}: invalid certificate encoding') from exc
    if not der:
        raise ValueError(f'{label}: empty certificate')
    return hashlib.sha256(der).hexdigest()


def verify(apk, bundle, apksigner, min_sdk=None):
    command = [apksigner, 'verify', '--verbose', '--print-certs-pem']
    if min_sdk is not None:
        command += ['--min-sdk-version', str(min_sdk)]
    apk_digest = certificate_digest(run(command + [str(apk)]), 'APK')
    result = run(['jarsigner', '-J-Duser.language=en', '-J-Duser.country=US',
                  '-verify', str(bundle)])
    if 'jar verified.' not in result or 'unsigned entries' in result:
        raise ValueError('AAB signature verification failed')
    bundle_digest = certificate_digest(run([
        'keytool', '-printcert', '-rfc', '-jarfile', str(bundle),
    ]), 'AAB')
    if apk_digest != bundle_digest:
        raise ValueError('APK and AAB signing certificates do not match')
    return apk_digest


def record(apk, bundle, apksigner, metadata):
    signer = verify(apk, bundle, apksigner)
    sha = hashlib.sha256(bundle.read_bytes()).hexdigest()
    apk_sha = hashlib.sha256(apk.read_bytes()).hexdigest()
    (bundle.parent / 'SHA256SUMS.txt').write_text(
        f'{sha}  {bundle.name}\n{apk_sha}  {apk.name}\n')
    (bundle.parent / 'release-provenance.json').write_text(json.dumps({
        **metadata, 'sha256': sha, 'apk_sha256': apk_sha, 'signer_sha256': signer,
    }, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apk', required=True, type=Path)
    parser.add_argument('--bundle', required=True, type=Path)
    parser.add_argument('--apksigner', required=True)
    args = parser.parse_args()
    record(args.apk, args.bundle, args.apksigner, {
        'commit': os.environ['GITHUB_SHA'],
        'run_id': os.environ['GITHUB_RUN_ID'],
        'application_id': 'com.ticash.flupflap',
        'version_code': int(os.environ['RELEASE_VERSION_CODE']),
        'version_name': os.environ['RELEASE_VERSION_NAME'],
        'api_base_url': os.environ['RELEASE_API_BASE_URL'],
    })


if __name__ == '__main__':
    main()
