import { defineComponent, shallowRef, watch } from 'vue';
import { Alert, Dialog } from 'frappe-ui';
import { hasFix, proofStamp } from '../domain/services/hr';
import type { GeoFix } from '../domain/types';
import { Button } from './shared';

/** Asks the browser for one GPS fix; a refusal or timeout comes back as { error } instead of failing. */
export function getFix(): Promise<GeoFix> {
  if (!('geolocation' in navigator)) return Promise.resolve({ error: 'This browser cannot share location' });
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6, accuracyM: Math.round(p.coords.accuracy) }),
      (e) => resolve({ error: e.code === e.PERMISSION_DENIED ? 'Location was not shared' : e.code === e.TIMEOUT ? 'Location timed out' : 'Location unavailable' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    ),
  );
}

/** Draws the stamp lines in a dark band across the bottom of the photo, sized to the photo's width. */
function drawStamp(canvas: HTMLCanvasElement, lines: string[]) {
  const g = canvas.getContext('2d')!;
  const size = Math.max(12, Math.round(canvas.width / 36));
  const pad = Math.round(size * 0.6);
  const band = lines.length * size * 1.3 + pad * 2;
  g.fillStyle = 'rgba(0, 0, 0, 0.6)';
  g.fillRect(0, canvas.height - band, canvas.width, band);
  g.fillStyle = 'white';
  g.font = `600 ${size}px sans-serif`;
  g.textBaseline = 'top';
  lines.forEach((line, i) => g.fillText(line, pad, canvas.height - band + pad + i * size * 1.3, canvas.width - pad * 2));
}

/** Longest side of a selfie: small, because one is taken every day and photos share the browser's storage. */
const SELFIE_PX = 200;

/**
 * Live camera for proof photos. The photo is taken from the camera's own picture, so the gallery can't be used,
 * and the time, GPS position and employee are stamped onto it the moment it is taken.
 * Saved as a small JPEG data: URL (longest side 800 px) so it fits in the browser's storage.
 * With isSelfie it uses the front camera and adds no stamp: the log in itself keeps the time and place.
 * shortcut: photos live in localStorage (about 5 MB, roughly 60–100 photos); move them to a server or IndexedDB before real use.
 */
export const CameraCapture = defineComponent((props: { photo: string; who: string; isSelfie?: boolean; onPhoto: (photo: string, fix?: GeoFix) => void }) => {
  const video = shallowRef<HTMLVideoElement | null>(null);
  const error = shallowRef('');
  const isLive = shallowRef(false);
  const isLocating = shallowRef(false);
  const locError = shallowRef('');
  // The camera is on only while there is no photo to show, and always goes off when the form closes.
  watch(
    () => props.photo,
    (photo, _, onCleanup) => {
      if (photo) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        error.value = 'This browser cannot open the camera. On a phone the app must be opened over https.';
        return;
      }
      let stream: MediaStream | undefined;
      let isGone = false;
      onCleanup(() => {
        isGone = true;
        stream?.getTracks().forEach((t) => t.stop());
        isLive.value = false;
      });
      navigator.mediaDevices
        .getUserMedia({ video: { facingMode: { ideal: props.isSelfie ? 'user' : 'environment' } }, audio: false })
        .then((s) => {
          if (isGone || !video.value) return s.getTracks().forEach((t) => t.stop());
          stream = s;
          video.value.srcObject = s;
          error.value = '';
          isLive.value = true;
        })
        .catch((e: DOMException) => {
          error.value = e.name === 'NotAllowedError' ? 'The camera was not allowed. Allow the camera for this site and try again.' : 'No camera was found. Use a phone with a camera.';
        });
    },
    { immediate: true, flush: 'post' },
  );
  return () => {
    const { photo, who, isSelfie, onPhoto } = props;
    const snap = async () => {
      const v = video.value;
      if (!v?.videoWidth) return;
      // Freeze the frame first, so the photo is the moment the button was pressed.
      const at = new Date().toISOString();
      const k = Math.min(1, (isSelfie ? SELFIE_PX : 800) / Math.max(v.videoWidth, v.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(v.videoWidth * k);
      canvas.height = Math.round(v.videoHeight * k);
      canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
      if (isSelfie) return onPhoto(canvas.toDataURL('image/jpeg', 0.7));
      locError.value = '';
      isLocating.value = true;
      const fix = await getFix();
      isLocating.value = false;
      if (!hasFix(fix)) {
        locError.value = `${fix.error}. The photo needs your location stamped on it: allow location for this site and take it again.`;
        return;
      }
      drawStamp(canvas, proofStamp(at, fix, who));
      onPhoto(canvas.toDataURL('image/jpeg', 0.7), fix);
    };
    return (
      <div class="flex flex-col gap-2">
        <span class="font-medium">{isSelfie ? 'Selfie' : 'Photo'}</span>
        {!isSelfie && <span class="text-ink-gray-6">Take a photo at the place with the camera as proof of work. The time and your location are stamped on it.</span>}
        {photo ? (
          <>
            <img src={photo} alt={isSelfie ? 'Selfie to be saved' : 'Photo to be saved, stamped with time and location'} class="max-h-56 w-auto self-start rounded-4" />
            <Button label="Retake" tooltip="Take the photo again" onClick={() => onPhoto('')} />
          </>
        ) : error.value ? (
          <Alert theme="red" title="Can't open the camera" description={error.value} />
        ) : (
          <>
            <video ref={video} autoplay playsinline muted aria-label="Camera view" class="max-h-56 w-full rounded-4 object-cover" />
            {locError.value && <Alert theme="red" title="Location not found" description={locError.value} />}
            <Button
              label={isLocating.value ? 'Getting your location…' : isLive.value ? 'Take photo' : 'Opening camera…'}
              tooltip={isSelfie ? 'Take the selfie now' : 'Take the proof photo now; the time and your location are stamped on it'}
              disabled={!isLive.value || isLocating.value}
              onClick={snap}
            />
          </>
        )}
      </div>
    );
  };
});

/** A thumbnail of the proof photo, with a button that opens it full size. */
export const PhotoProof = defineComponent((props: { photo: string; title: string }) => {
  const isOpen = shallowRef(false);
  return () => {
    const { photo, title } = props;
    return (
      <>
        <div class="flex flex-col gap-1 items-start">
          <img src={photo} alt={`Proof photo for ${title}`} class="h-16 w-auto rounded-4" />
          <Button label="View photo" tooltip="Open the proof photo full size" onClick={() => (isOpen.value = true)} variant="ghost" />
        </div>
        <Dialog open={isOpen.value} onUpdate:open={(o: boolean) => (isOpen.value = o)} title={`Proof: ${title}`} size="2xl">
          <img src={photo} alt={`Proof photo for ${title}`} class="h-auto w-full rounded-4" />
        </Dialog>
      </>
    );
  };
});

/** Pick or, on a phone, take a picture for a form. Unlike CameraCapture it proves nothing, so the gallery is fine. */
export const PhotoField = defineComponent((props: { label: string; photo?: string; onPhoto: (photo: string) => void }) => {
  const error = shallowRef('');
  const pick = async (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    error.value = '';
    props.onPhoto('');
    if (!file) return;
    try {
      props.onPhoto(await shrinkImage(file));
    } catch {
      error.value = 'That file could not be read as a photo. Pick a JPG or PNG.';
    }
  };
  return () => (
    <>
      <label class="flex flex-col gap-1.5 text-sm text-ink-gray-6">
        {props.label}
        <input type="file" accept="image/*" class="text-base text-ink-gray-8" onChange={pick} />
      </label>
      {error.value && <p role="alert" class="text-ink-red-7">{error.value}</p>}
      {props.photo && <img src={props.photo} alt="The photo to be saved" class="max-h-40 w-auto self-start rounded-4" />}
    </>
  );
});

/** A chosen picture as a small JPEG data: URL (longest side 800 px), so it fits in the browser's storage. */
export async function shrinkImage(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const k = Math.min(1, 800 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * k);
  canvas.height = Math.round(image.height * k);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.6);
}
