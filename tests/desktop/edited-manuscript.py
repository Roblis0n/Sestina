from pathlib import Path
import os,sys,hashlib,io,json
from zipfile import ZipFile,ZIP_STORED
from xml.etree import ElementTree as ET
source=Path(sys.argv[1]);target=Path(sys.argv[2]);mode=sys.argv[3]
assert mode in ['setup','edit','validate'] and source.name=='pass1.docx' and source.parent==target.parent and target.name=='review.docx'
assert os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
assert source.parent.resolve()==Path('.tmp/desktop-platform/delivery').resolve()
assert not target.is_symlink()
def title(data):
    with ZipFile(io.BytesIO(data)) as z:
        assert z.testzip() is None
        return ''.join(ET.fromstring(z.read('word/document.xml')).itertext())
if mode=='validate':
    assert '修改数据研究手稿' in title(target.read_bytes())
    for n in (1,2):
        p=source.parent
        with ZipFile(p/f'pass{n}.zip') as z:
            assert not z.testzip() and len(z.namelist())==len(set(z.namelist()))==5
            idx=json.loads(z.read('来源与运行索引.json'))
            assert idx['manuscript']['revisionId']==sys.argv[5] and len(idx['files'])==4
            for item in idx['files']:
                data=z.read(item['path'])
                assert len(data)==item['bytes'] and hashlib.sha256(data).hexdigest()==item['digest']
            for ext in ('pdf','docx'):
                assert z.read('研究稿件.'+ext)==(p/f'pass{n}.{ext}').read_bytes()
    sys.exit(0)
buf=io.BytesIO()
with ZipFile(source) as z,ZipFile(buf,'w',compression=ZIP_STORED) as out:
 for n in z.namelist():
  data=z.read(n)
  if mode=='edit' and n=='word/document.xml':
   assert '合成数据'.encode() in data
   data=data.replace('合成数据'.encode(),'修改数据'.encode(),1)
  out.writestr(n,data)
assert ('修改数据研究手稿' if mode=='edit' else '合成数据研究手稿') in title(buf.getvalue())
if mode=='setup':
 with target.open('xb') as f:f.write(buf.getvalue())
else:
 before=target.stat()
 assert before.st_size==len(buf.getvalue())
 target.write_bytes(buf.getvalue())
 os.utime(target,(1710000000,1710000000))
 after=target.stat()
 assert before.st_ino==after.st_ino and before.st_mtime_ns==after.st_mtime_ns and before.st_size==after.st_size
 print(json.dumps(dict(pid=os.getpid(),digest=hashlib.sha256(target.read_bytes()).hexdigest(),size=after.st_size)))
