import { Box, Stack, Typography } from '@mui/material';

export const APP_NAME = 'GrihaSetu';
export const APP_TAGLINE = 'Bridging homes & society';

/** GrihaSetu mark: a home whose doorway is a bridge arch, standing on a bridge deck. */
export function GrihaSetuMark({ size = 36, rounded = true }: { size?: number; rounded?: boolean }) {
  const id = `gs-${size}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={APP_NAME} style={{ flexShrink: 0, display: 'block' }}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF8F3A" /><stop offset="1" stopColor="#3949AB" /></linearGradient></defs>
      <rect width="64" height="64" rx={rounded ? 16 : 0} fill={`url(#${id})`} />
      <path d="M15 30 L32 16 L49 30" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 29 V47 M44 29 V47" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M27 47 V41 a5 5 0 0 1 10 0 V47" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <path d="M9 48 H55" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" />
    </svg>
  );
}

/** Mark + wordmark. `light` for dark backgrounds. */
export function GrihaSetuLogo({ size = 36, light, tagline }: { size?: number; light?: boolean; tagline?: boolean }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center">
      <GrihaSetuMark size={size} />
      <Box>
        <Typography sx={{ fontWeight: 800, fontSize: size * 0.5, lineHeight: 1.1, letterSpacing: '-0.01em', color: light ? '#fff' : 'text.primary' }}>
          Griha<Box component="span" sx={{ color: light ? '#FFB877' : '#E8742A' }}>Setu</Box>
        </Typography>
        {tagline && <Typography sx={{ fontSize: Math.max(10, size * 0.28), color: light ? 'rgba(255,255,255,.7)' : 'text.secondary' }}>{APP_TAGLINE}</Typography>}
      </Box>
    </Stack>
  );
}

/** Society logo if uploaded, otherwise the GrihaSetu mark. */
export function SocietyLogo({ societyId, version, size = 38, name }: { societyId?: number; version?: number | null; size?: number; name?: string }) {
  if (societyId && version) {
    return (
      <Box component="img" src={`/api/public/societies/${societyId}/logo?v=${version}`} alt={name ?? 'Society logo'}
        sx={{ width: size, height: size, objectFit: 'contain', borderRadius: 2, bgcolor: '#fff', p: 0.4, flexShrink: 0 }} />
    );
  }
  return <GrihaSetuMark size={size} />;
}

/** Reads an image file into a data URL, refusing anything over `maxKb`. */
export function readImage(file: File, maxKb = 500): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) { reject(new Error('Choose a PNG, JPG, WEBP or SVG image')); return; }
    if (file.size > maxKb * 1024) { reject(new Error(`Logo must be smaller than ${maxKb} KB`)); return; }
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}
