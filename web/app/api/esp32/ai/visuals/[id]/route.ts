import { authenticateEsp32Device } from '@/lib/esp32-device-auth';
import { getVisualArtifact } from '@/lib/ai-visual';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateEsp32Device(req, { updateLastSeen: false });
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const data = getVisualArtifact(auth, id);
  if (!data) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(data.length),
      'Cache-Control': 'private, no-store',
      'X-WQN-Compression': 'zlib',
    },
  });
}
