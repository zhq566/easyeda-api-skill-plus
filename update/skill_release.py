"""Read only stable GitHub releases; never use the installation's Git remote."""
import hashlib, io, json, os, re, stat, subprocess, zipfile
from pathlib import Path, PureWindowsPath

REPO = 'easyeda/easyeda-api-skill'
ASSET = 'easyeda-api-skill.zip'


def fetch(url, seconds, limit):
    curl = Path(os.environ['SystemRoot']) / 'System32/curl.exe'
    return subprocess.check_output([str(curl), '-q', '-fsSL', '--proto', '=https',
        '--proto-redir', '=https', '--connect-timeout', '8', '--max-time', str(seconds),
        '--max-filesize', str(limit), url], timeout=seconds + 3)


def number(version):
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('需人工检查版本：' + version)
    return tuple(map(int, version.split('.')))


def latest():
    release = json.loads(fetch(f'https://api.github.com/repos/{REPO}/releases/latest', 15, 2 << 20))
    tag = release['tag_name']
    version = tag.removeprefix('v')
    number(version)
    if release['draft'] or release['prerelease']:
        raise ValueError('非稳定版')
    asset, = [a for a in release['assets'] if a['name'] == ASSET]
    url = f'https://github.com/{REPO}/releases/download/{tag}/{ASSET}'
    if asset['browser_download_url'] != url or not re.fullmatch('sha256:[a-f0-9]{64}', asset.get('digest') or ''):
        raise ValueError('发布地址或 SHA-256 无效')
    return version, release['published_at'], url, asset['digest']


def download(root, url, digest):
    data = fetch(url, 90, 16 << 20)
    if 'sha256:' + hashlib.sha256(data).hexdigest() != digest:
        raise ValueError('SHA-256 不匹配')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 5000 or sum(i.file_size for i in entries) > 64 << 20:
            raise ValueError('发布包过大')
        for item in entries:
            parts = item.filename.rstrip('/').split('/')
            if (parts[0] != 'easyeda-api' or stat.S_ISLNK(item.external_attr >> 16)
                    or any(not p or p.endswith((' ', '.')) or ':' in p or '\\' in p
                           or PureWindowsPath(p).is_reserved() or p.lower() in ('.git','node_modules') for p in parts)):
                raise ValueError('非法发布路径：' + item.filename)
            if item.is_dir():
                continue
            path = root.joinpath(*parts[1:])
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open('xb') as stream:
                stream.write(archive.read(item))
