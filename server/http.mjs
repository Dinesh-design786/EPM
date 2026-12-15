export function reject(status, message) {
  throw Object.assign(Error(message), { status });
}
export async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32000) reject(413, 'Listing is too long.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    reject(400, 'Invalid request.');
  }
}
