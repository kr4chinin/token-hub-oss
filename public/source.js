export async function overview() {
  const response = await fetch("/api/overview");
  if (!response.ok) throw Error("Overview unavailable");
  return response.json();
}
