import { useCallback, useEffect, useRef, useState } from 'react';
import { getOdaUploadAccept, isOdaUploadSupported, uploadOdaFile } from './odaApi';

export interface UploadItem {
  id: number;
  name: string;
  /** 0..100 */
  percent: number;
  phase: 'uploading' | 'converting' | 'error';
  error?: string;
}

/** Quản lý các lượt upload lên server ODA; `onFinished` được gọi mỗi khi một file upload + tạo job xong. */
export function useOdaUploads(onFinished: () => void) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const [accept, setAccept] = useState('');
  const nextId = useRef(0);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  useEffect(() => { getOdaUploadAccept().then(setAccept).catch(() => {}); }, []);

  const patch = (id: number, p: Partial<UploadItem>) =>
    setItems(list => list.map(i => (i.id === id ? { ...i, ...p } : i)));

  const upload = useCallback((files: File[]) => {
    for (const file of files) {
      const id = ++nextId.current;
      setItems(list => [...list, { id, name: file.name, percent: 0, phase: 'uploading' }]);
      (async () => {
        if (!(await isOdaUploadSupported(file.name))) throw new Error('Định dạng file không được hỗ trợ');
        await uploadOdaFile(file, r => patch(id, r >= 1 ? { percent: 100, phase: 'converting' } : { percent: Math.round(r * 100) }));
        setItems(list => list.filter(i => i.id !== id));
        finishedRef.current();
      })().catch(e => {
        console.error('[ODA upload]', e);
        patch(id, { phase: 'error', error: e instanceof Error ? e.message : String(e) });
      });
    }
  }, []);

  const dismiss = useCallback((id: number) => setItems(list => list.filter(i => i.id !== id)), []);

  return { items, accept, upload, dismiss };
}
