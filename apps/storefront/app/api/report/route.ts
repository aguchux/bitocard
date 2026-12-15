import { customerFetch } from "@/lib/customer";
import { reportPdfApiPath, reportPeriod } from "@/lib/report";

/** The signed-in customer's report as a PDF, read through the API with their session and downloaded, never cached. */
export async function GET(request: Request) {
  const period = reportPeriod(new URL(request.url).searchParams.get("period") ?? undefined);
  const res = await customerFetch("GET", reportPdfApiPath(period));
  if (!res?.ok) {
    const message = res?.status === 401 ? "Sign in to download your report." : "Your report could not be made right now. Try again shortly.";
    return new Response(message, { status: res?.status ?? 502, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  return new Response(res.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": res.headers.get("content-disposition") ?? 'attachment; filename="bitocard-report.pdf"',
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
    },
  });
}
