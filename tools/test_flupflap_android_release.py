"""Exercise release verification with disposable, genuinely signed APK/JAR files."""

from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import zipfile

from flupflap_android_release import certificate_digest, verify


class ReleaseSignatureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for tool in ('keytool', 'jarsigner', 'apksigner'):
            if not shutil.which(tool):
                raise RuntimeError(f'Required real signing tool is missing: {tool}')
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        cls.password = 'disposable-test-fixture-only'
        cls.keys = []
        for index in range(2):
            key = cls.root / f'fixture-{index}.jks'
            cls.command(['keytool', '-genkeypair', '-keystore', str(key),
                         '-storepass', cls.password, '-keypass', cls.password,
                         '-alias', 'fixture', '-keyalg', 'RSA', '-keysize', '2048',
                         '-validity', '2', '-dname', f'CN=Disposable fixture {index}'])
            cls.keys.append(key)
        unsigned = cls.root / 'unsigned.apk'
        with zipfile.ZipFile(unsigned, 'w') as archive:
            archive.writestr('AndroidManifest.xml', '<manifest package="test.fixture"/>')
            archive.writestr('classes.dex', b'disposable fixture')
        cls.apk = cls.root / 'signed.apk'
        cls.command(['apksigner', 'sign', '--min-sdk-version', '24',
                     '--ks', str(cls.keys[0]), '--ks-pass', f'pass:{cls.password}',
                     '--out', str(cls.apk), str(unsigned)])
        cls.bundles = []
        for index, key in enumerate(cls.keys):
            bundle = cls.root / f'signed-{index}.aab'
            with zipfile.ZipFile(bundle, 'w') as archive:
                archive.writestr('base/dex/classes.dex', b'disposable fixture')
            cls.command(['jarsigner', '-keystore', str(key), '-storepass', cls.password,
                         str(bundle), 'fixture'])
            cls.bundles.append(bundle)

    @staticmethod
    def command(command):
        return subprocess.run(command, capture_output=True, text=True, check=True).stdout

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_matching_real_signatures(self):
        exported = self.command(['keytool', '-exportcert', '-rfc', '-keystore',
                                 str(self.keys[0]), '-storepass', self.password,
                                 '-alias', 'fixture'])
        self.assertEqual(verify(self.apk, self.bundles[0], 'apksigner', min_sdk=24),
                         certificate_digest(exported, 'fixture'))

    def test_different_real_signers_rejected(self):
        with self.assertRaisesRegex(ValueError, 'do not match'):
            verify(self.apk, self.bundles[1], 'apksigner', min_sdk=24)

    def test_tampered_apk_rejected(self):
        tampered = self.root / 'tampered.apk'
        shutil.copyfile(self.apk, tampered)
        with zipfile.ZipFile(tampered, 'a') as archive:
            archive.writestr('injected.txt', b'untrusted')
        with self.assertRaises(ValueError):
            verify(tampered, self.bundles[0], 'apksigner', min_sdk=24)

    def test_tampered_signed_bundle_entry_rejected(self):
        tampered = self.root / 'tampered.aab'
        with zipfile.ZipFile(self.bundles[0]) as source, zipfile.ZipFile(tampered, 'w') as target:
            for entry in source.infolist():
                target.writestr(entry, b'changed' if entry.filename.endswith('.dex')
                                else source.read(entry))
        with self.assertRaises(ValueError):
            verify(self.apk, tampered, 'apksigner', min_sdk=24)

    def test_added_unsigned_bundle_entry_rejected(self):
        tampered = self.root / 'unsigned-entry.aab'
        shutil.copyfile(self.bundles[0], tampered)
        with zipfile.ZipFile(tampered, 'a') as archive:
            archive.writestr('injected.txt', b'untrusted')
        with self.assertRaises(ValueError):
            verify(self.apk, tampered, 'apksigner', min_sdk=24)

    def test_unsigned_bundle_rejected(self):
        unsigned = self.root / 'unsigned.aab'
        with zipfile.ZipFile(unsigned, 'w') as archive:
            archive.writestr('base/dex/classes.dex', b'unsigned')
        with self.assertRaises(ValueError):
            verify(self.apk, unsigned, 'apksigner', min_sdk=24)

    def test_missing_or_multiple_certificates_rejected(self):
        pem = '-----BEGIN CERTIFICATE-----\nYQ==\n-----END CERTIFICATE-----'
        for content in ('SHA256: abcd', pem + '\n' + pem):
            with self.subTest(content=content), self.assertRaises(ValueError):
                certificate_digest(content, 'fixture')


if __name__ == '__main__':
    unittest.main()
