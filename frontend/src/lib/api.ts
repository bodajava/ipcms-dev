const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface EchoRequestPayload {
  fullName: string;
  phone: string;
  city: string;
  notes?: string;
}

export interface EchoResponse {
  received: EchoRequestPayload;
  receivedAt: string;
}

export async function postInspectionRequestEcho(
  payload: EchoRequestPayload,
): Promise<EchoResponse> {
  const res = await fetch(`${API_URL}/health/echo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Request failed with status ${res.status}`);
  }

  return res.json();
}
