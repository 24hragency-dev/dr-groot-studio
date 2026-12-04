"""Validate a user-supplied clean release without modifying the installed app."""
import sys,json,zipfile,hashlib
from pathlib import Path,PurePosixPath
archive,stage,expected=sys.argv[1:4];archive=Path(archive);stage=Path(stage).resolve()
if hashlib.sha256(archive.read_bytes()).hexdigest()!=expected.lower():raise RuntimeError('Update ZIP checksum does not match the expected release')
with zipfile.ZipFile(archive) as z:
    if len(z.infolist())>500 or sum(i.file_size for i in z.infolist())>30*1024*1024:raise RuntimeError('Update is larger than a clean app release')
    if any((i.external_attr>>16)&0o170000==0o120000 for i in z.infolist()):raise RuntimeError('Update cannot contain symlinks')
    names=z.namelist();prefix='DR-Groot-Studio/'
    if any(not n.startswith(prefix) or '..' in PurePosixPath(n).parts or '\\' in n or ':' in n for n in names):raise RuntimeError('Unsafe update paths')
    manifest=json.loads(z.read(prefix+'MANIFEST.json'));allowed=set(manifest['files'])|{'MANIFEST.json'}
    if set(n[len(prefix):] for n in names)!=allowed:raise RuntimeError('Update contains files outside its manifest')
    protected={'.env','.enc','.log','studio.config.json','studio-data.json','standalone-state.json','buffer-publish-queue.json','telegram.env'}
    for n in allowed:
        p=PurePosixPath(n)
        if p.name in protected or p.suffix.lower() in ['.enc','.env','.log','.key','.pem'] or (p.suffix.lower()=='.json' and n not in ['MANIFEST.json','setup-sources.json','release-channel.json']) or any(x in p.parts for x in ['config','jobs','previews','versions','backups','work','outputs','downloads','runtimes','.git']):raise RuntimeError('Update contains private state')
        if n!='MANIFEST.json' and hashlib.sha256(z.read(prefix+n)).hexdigest()!=manifest['files'][n]:raise RuntimeError('Update file checksum failed')
    stage.mkdir(parents=True,exist_ok=False)
    for n in allowed:
        target=(stage/n).resolve()
        if stage not in target.parents:raise RuntimeError('Unsafe extraction path')
        target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(z.read(prefix+n))
print(json.dumps({'staged':str(stage),'files':len(allowed),'applied':False,'next':'From a configured portable app, run Apply Staged Update.cmd and select this staging folder. It preserves your settings, media and history and backs up old code. Development installations use their own release activation process.'}))
