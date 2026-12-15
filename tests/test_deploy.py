"""Offline deployment layout tests. Use only disposable directories and fixtures."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class Layout(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.private = self.root / '.private'
        shutil.copyfile(Path(__file__).resolve().parents[1] / 'deploy.py', self.root / 'deploy.py')
        (self.root / 'src').mkdir()
        (self.root / 'src/worker.mjs').touch()
        self.git('init', '-q')

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, text=True)

    def init(self, success=True):
        result = subprocess.run([sys.executable,'deploy.py','--init-only'], cwd=self.root,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, success, result.stderr)
        self.assertNotIn('private-fixture', result.stdout+result.stderr)

    def test_new(self):
        self.init()
        self.assertEqual(self.private.stat().st_mode & 0o777, 0o700)
        self.assertFalse((self.private / '.secrets.json').exists())
        (self.private / 'extra').touch()
        self.git('add','.')
        self.assertNotIn('.private',self.git('ls-files'))

    def test_upgrade(self):
        fixtures={'.secrets.json':'{"value":"private-fixture"}','.deployment.json':'{}',
                  'wrangler.json':'{"main":"worker.mjs"}'}
        for name,value in fixtures.items():
            (self.root / name).write_text(value)
        (self.root / '.wrangler').mkdir()
        self.init()
        self.init()
        self.assertTrue((self.private / '.wrangler').is_dir())
        for name,value in fixtures.items():
            self.assertFalse((self.root / name).exists())
            dest=self.private / name
            self.assertEqual(dest.stat().st_mode & 0o777, 0o600)
            if name=='wrangler.json':
                self.assertEqual(json.loads(dest.read_text())['main'],'../src/worker.mjs')
            else:
                self.assertEqual(dest.read_text(),value)
        self.git('add','.')
        self.assertNotIn('.private',self.git('ls-files'))

    def test_conflict(self):
        self.init()
        (self.private / '.deployment.json').write_text('{}')
        (self.root / '.deployment.json').write_text('{"db":1}')
        (self.root / '.secrets.json').write_text('private-fixture')
        self.init(False)
        self.assertTrue((self.root / '.secrets.json').exists())
        self.assertEqual((self.private / '.deployment.json').read_text(),'{}')

    def test_tracked(self):
        (self.root / '.secrets.json').touch()
        self.git('add','.secrets.json')
        self.init(False)
        self.assertTrue((self.root / '.secrets.json').exists())

    def test_missing(self):
        (self.root / '.deployment.json').write_text('{}')
        self.init(False)
        self.assertFalse((self.private / '.secrets.json').exists())

    def test_symlink(self):
        self.private.symlink_to(self.root, target_is_directory=True)
        self.init(False)


if __name__ == '__main__':
    unittest.main()
