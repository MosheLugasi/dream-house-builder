import { useEffect, useState } from 'react';
import { craftReady } from '../../craft/ready';
import { requestThumbnail } from '../thumbnails';

/** A small picture of a design from the garage (`craft-…`) or of a starting point (`preset-…`). */
export function CraftThumb({ id, rev }: { id: string; rev?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let stop = () => {};
    let gone = false;
    craftReady().then(
      () => {
        if (!gone) stop = requestThumbnail(rev === undefined ? id : `${id}|rev=${rev}`, setUrl);
      },
      () => {},
    );
    return () => {
      gone = true;
      stop();
    };
  }, [id, rev]);
  return url ? <img src={url} alt="" draggable={false} /> : <span className="vp-thumb-wait" aria-hidden="true" />;
}
