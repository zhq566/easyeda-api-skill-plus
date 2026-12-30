"""Update official files in place, never replace the enhanced Git checkout."""
import argparse, hashlib, json, os, re, sys, tempfile, shutil, time
from pathlib import Path
import skill_release as release

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
BASE = 'update/official.json'
ENTRY = 'SKILL.md'
PACKAGES = ('package.json', 'package-lock.json')


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data.replace(b'\r\n', b'\n')).hexdigest()


def baseline(folder, version, published, checksum):
    files = {p.relative_to(folder).as_posix(): digest(p.read_bytes())
             for p in sorted(folder.rglob('*')) if p.is_file()}
    return dict(repo=release.REPO, version=version, published=published, digest=checksum, files=files)


def encode(obj):
    return (json.dumps(obj, indent=2, ensure_ascii=False)+'\n').encode()


def target(key):
    path = ROOT / key
    require(path.resolve()==path and path.is_relative_to(ROOT) and '..' not in path.parts, key)
    return path


def bump(key, data, old, new):
    text = data.decode('utf-8')
    if key == ENTRY:
        match = re.compile(r'(?m)^(  version: ")'+re.escape(old)+'"(?=\r?$)')
        result, count = match.subn(lambda m:m[1]+new+'"', text, count=1)
        require(count==1, '入口版本不匹配')
        return result.encode()
    obj = json.loads(text)
    nodes = [obj] + ([obj['packages']['']] if key==PACKAGES[1] else [])
    for node in nodes:
        require(node['version']==old, key+' 版本不一致')
        node['version']=new
    result = text.replace('"version": "'+old+'"', '"version": "'+new+'"', len(nodes))
    require(json.loads(result)==obj, key+' 格式需人工审核')
    return result.encode()


def version_only(folder, base, incoming):
    """Compare official releases, not the locally enhanced installation."""
    a, b = base['files'], incoming['files']
    if a.keys() != b.keys():
        return False
    changed = {k for k in a if a[k] != b[k]}
    if not changed.issubset({ENTRY, *PACKAGES}):
        return False
    for key in changed:
        original = bump(key, (folder/key).read_bytes(), incoming['version'], base['version'])
        if digest(original) != a[key]:
            return False
    return True


def plan(folder, base, incoming):
    old, new = base['version'], incoming['version']
    a,b = base['files'], incoming['files']
    require(a.keys()<=b.keys(), '官方删除文件，需审核：'+str(a.keys()-b.keys()))
    if version_only(folder, base, incoming):
        return {}
    changes = {}
    for key, value in b.items():
        if a.get(key)==value:
            require(key not in (ENTRY,*PACKAGES), key+' 未同步版本')
            continue
        path = target(key)
        raw = (folder/key).read_bytes()
        current = path.read_bytes() if path.exists() else None
        if key in (ENTRY,*PACKAGES):
            require(digest(bump(key,raw,new,old))==a[key], '官方入口或依赖有实质变化：'+key)
            updated = bump(key,current,old,new)
        else:
            require(key.endswith('.md') and key.lower()!=ENTRY.lower() and
                    (key in a or re.fullmatch(r'(?:guide|references)/[\w./-]+\.md',key))
                    and path.name.lower()!='skill.md', '需审核新增路径或脚本：'+key)
            require((key not in a and current is None) or
                    (key in a and current is not None and digest(current)==a[key]), '本地冲突：'+key)
            updated = raw
        changes[key]=(current,updated)
    changes[BASE]=(target(BASE).read_bytes(),encode(incoming))
    return changes


def put(path, data):
    path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        tmp=Path(f.name)
        f.write(data)
    try: tmp.replace(path)
    finally: tmp.unlink(missing_ok=True)


def commit(changes, backup):
    backup.mkdir(parents=True)
    done=[]
    for key,(before,after) in changes.items():
        if before is not None: put(backup/key,before)
    put(backup/'added.json',encode([k for k,(v,_) in changes.items() if v is None]))
    print('备份：',backup)
    try:
        for key,(before,after) in changes.items():
            path=target(key)
            require((path.read_bytes() if path.exists() else None)==before,'并发修改：'+key)
            put(path,after)
            done.append(key)
        require(all(target(k).read_bytes()==v for k,(_,v) in changes.items()),'写入校验失败')
    except BaseException:
        for key in reversed(done):
            before,after=changes[key]
            path=target(key)
            if path.read_bytes()!=after: continue
            if before is None: path.unlink()
            else: put(path,before)
        raise


def run(apply):
    base=json.loads(target(BASE).read_bytes())
    current=base['version']
    print('增强版官方基线：',current,base['published'])
    require(base['repo']==release.REPO,'发布源不符')
    for key in (ENTRY,*PACKAGES): bump(key,target(key).read_bytes(),current,current)
    version,date,url,checksum=release.latest()
    print('官方稳定版：',version,date)
    if release.number(version)<=release.number(current):
        require(version!=current or checksum==base['digest'],'同版本发布包摘要发生变化')
        print('无需升级，不降级。')
        return
    with tempfile.TemporaryDirectory() as tmp:
        folder=Path(tmp)/'official'
        release.download(folder,url,checksum)
        changes=plan(folder,base,baseline(folder,version,date,checksum))
        if not changes:
            print('仅版本号变化，无实质更新；跳过，保留当前版本和官方基线。')
            return
        print('预检通过，拟更新：',', '.join(changes))
        if apply:
            commit(changes,Path(os.environ['LOCALAPPDATA'])/'EasyEDA-Skill-Backups'/str(time.time_ns()))
            print('升级成功：',current,'->',version,'请重载窗口。')
        else: print('仅预检，未写入。')


if __name__=='__main__':
    import msvcrt
    sys.stdout.reconfigure(encoding='utf-8',line_buffering=True)
    parser=argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('--apply',action='store_true')
    args=parser.parse_args()
    try:
        with (HERE/'.lock').open('a+b') as lock:
            msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
            run(args.apply)
    except Exception as exc:
        print('STOP：',exc)
        sys.exit(1)
