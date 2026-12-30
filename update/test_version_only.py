"""Offline regression tests. No real installation or release is changed."""
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import update as u


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.local = Path(tmp.name).resolve()/'local'
        self.remote = self.local.parent/'release'
        root = patch.object(u, 'ROOT', self.local)
        root.start()
        self.addCleanup(root.stop)
        sources = {u.ENTRY:'---\nmetadata:\n  version: "1.0.0"\n---\nbody\n',
                   u.PACKAGES[0]:'{"version": "1.0.0", "dependencies": {"x": "2"}}',
                   u.PACKAGES[1]:'{"version": "1.0.0", "packages": {"": {"version": "1.0.0"}, "node_modules/x": {"version": "2"}}}',
                   'references/example.md':'original\n','scripts/example.js':'original\n'}
        for key, value in sources.items():
            p = self.local/key
            p.parent.mkdir(exist_ok=True, parents=True)
            p.write_bytes(value.encode())
        self.base = u.baseline(self.local,'1.0.0','date','old')
        shutil.copytree(self.local,self.remote)
        (self.local/u.BASE).parent.mkdir()
        (self.local/u.BASE).write_bytes(u.encode(self.base))
        with (self.local/u.ENTRY).open('ab') as f:
            f.write(b'local additions\n')
        for key in (u.ENTRY,*u.PACKAGES):
            p = self.remote/key
            p.write_bytes(u.bump(key,p.read_bytes(),'1.0.0','1.0.1'))

    def plan(self):
        return u.plan(self.remote,self.base,u.baseline(self.remote,'1.0.1','later','new'))

    def test_no_commit_or_baseline_advance(self):
        snapshot = lambda: {p:p.read_bytes() for p in self.local.rglob('*') if p.is_file()}
        before = snapshot()
        with patch.object(u.release,'latest',return_value=('1.0.1','later','url','new')), \
             patch.object(u.release,'download',side_effect=lambda folder,*args:shutil.copytree(self.remote,folder)), \
             patch.object(u,'commit') as commit:
            u.run(False)
            u.run(True)
            commit.assert_not_called()
        self.assertEqual(before,snapshot())

    def test_partial_and_tag_only(self):
        for key in (*u.PACKAGES,u.ENTRY):
            p = self.remote/key
            p.write_bytes(u.bump(key,p.read_bytes(),'1.0.1','1.0.0'))
            self.assertEqual(self.plan(),{})

    def test_docs_still_planned(self):
        (self.remote/'references/example.md').write_bytes(b'changed')
        changes = self.plan()
        self.assertEqual(changes['references/example.md'][1],b'changed')
        self.assertIn(b'local additions',changes[u.ENTRY][1])
        self.assertIn(u.BASE,changes)

    def test_deleted_file(self):
        (self.remote/u.PACKAGES[1]).unlink()
        with self.assertRaisesRegex(ValueError,'删除文件'):
            self.plan()

    def test_substantive_changes(self):
        for key in (u.ENTRY,*u.PACKAGES,'scripts/example.js','scripts/extra.js'):
            with self.subTest(key=key):
                p = self.remote/key
                previous = p.read_bytes() if p.exists() else None
                if key in u.PACKAGES:
                    p.write_bytes(previous.replace(b'"2"',b'"3"'))
                else:
                    p.write_bytes((previous or b'')+b'changed')
                with self.assertRaises(ValueError):
                    self.plan()
                if previous is None:
                    p.unlink()
                else:
                    p.write_bytes(previous)

    def test_conflict(self):
        for folder,text in [(self.local,b'local'),(self.remote,b'remote')]:
            (folder/'references/example.md').write_bytes(text)
        with self.assertRaisesRegex(ValueError,'本地冲突'):
            self.plan()


if __name__ == '__main__':
    unittest.main()
