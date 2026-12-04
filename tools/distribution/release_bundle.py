"""Build a release from a clean source checkout, never from private runtime data."""
from pathlib import Path,PurePosixPath
import json,hashlib,zipfile,re,sys
root=Path(__file__).resolve().parents[2] if (Path(__file__).resolve().parents[2]/'source-files.json').exists() else Path.cwd()
version=json.loads((root/'release-channel.json').read_text(encoding='utf-8-sig'))['version']
if not re.fullmatch(r'\d+\.\d+\.\d+',version):raise RuntimeError('Use a stable semantic release version')
names=json.loads((root/'source-files.json').read_text())
files={}
for name in names:
 p=PurePosixPath(name)
 if '..' in p.parts or p.is_absolute() or ':' in name or '\\' in name:raise RuntimeError('Unsafe source path')
 if any(x.lower() in ['config','jobs','previews','work','outputs','downloads','runtimes','backups','.git'] for x in p.parts):raise RuntimeError('Private directory in release')
 if p.suffix.lower() in ['.env','.enc','.log','.key','.pem']:raise RuntimeError('Secret file in release')
 if p.suffix=='.json' and name not in ['setup-sources.json','release-channel.json']:raise RuntimeError('Runtime JSON in release')
 source=root/name
 if source.is_symlink():raise RuntimeError('Symlink in release')
 data=source.read_bytes()
 if p.suffix.lower() in ['.mjs','.js','.html','.ps1','.py','.json','.txt','.md','.css','.cmd']:
  text=data.decode('utf-8-sig')
  if re.search(r'GOCSPX-[A-Za-z0-9_-]{12,}|[0-9]{8,12}:[A-Za-z0-9_-]{30,}|C:\\\\Users\\\\roles|C:\\Users\\roles|improvements-dome-mil-isbn|hermes_ej6s3eurum2cdizf_bot',text):raise RuntimeError('Owner reference or credential pattern in '+name)
 files[name]=data
manifest={'product':'DR Groot Studio','version':version,'edition':'Windows x64 local app','files':{n:hashlib.sha256(b).hexdigest() for n,b in files.items()}}
out=root/'dist';out.mkdir(exist_ok=True)
archive=out/'DR-Groot-Studio-Windows.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
 for n,b in files.items():z.writestr('DR-Groot-Studio/'+n,b)
 z.writestr('DR-Groot-Studio/MANIFEST.json',json.dumps(manifest,indent=2))
(out/'DR-Groot-Studio-Windows.sha256.txt').write_text(hashlib.sha256(archive.read_bytes()).hexdigest()+'  '+archive.name+'\n')
print(json.dumps({'version':version,'files':len(files),'bytes':archive.stat().st_size}))
