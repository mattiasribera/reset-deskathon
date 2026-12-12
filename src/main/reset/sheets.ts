/**
 * Minimal Google Sheets client: refresh an access token, create the orders
 * spreadsheet, append a row. Every call goes through the injected fetch, so
 * tests never reach Google. Errors never include tokens.
 */
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) =>
  Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface ClienteOAuth { clientId: string; clientSecret: string }

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';

export async function accesoDesdeRefresh(fetch: Fetch, cliente: ClienteOAuth, refresh: string):
  Promise<{ ok: true; token: string } | { ok: false; revocado: boolean }> {
  try {
    const r = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token', refresh_token: refresh, client_id: cliente.clientId, client_secret: cliente.clientSecret
      }).toString()
    });
    const cuerpo = (await r.json().catch(() => ({}))) as { access_token?: unknown; error?: unknown };
    if (r.ok && typeof cuerpo.access_token === 'string') return { ok: true, token: cuerpo.access_token };
    return { ok: false, revocado: cuerpo.error === 'invalid_grant' };
  } catch {
    return { ok: false, revocado: false };
  }
}

function autorizado(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

export async function crearHoja(fetch: Fetch, token: string, titulo: string, columnas: string[]): Promise<string> {
  const r = await fetch(SHEETS_URL, {
    method: 'POST',
    headers: autorizado(token),
    body: JSON.stringify({
      properties: { title: titulo },
      sheets: [{
        properties: { title: 'Pedidos', gridProperties: { frozenRowCount: 1 } },
        data: [{ startRow: 0, startColumn: 0, rowData: [{ values: columnas.map((c) => ({ userEnteredValue: { stringValue: c } })) }] }]
      }]
    })
  });
  const cuerpo = (await r.json().catch(() => ({}))) as { spreadsheetId?: unknown };
  if (!r.ok || typeof cuerpo.spreadsheetId !== 'string') throw new Error(`Google Sheets rejected the spreadsheet (HTTP ${r.status})`);
  return cuerpo.spreadsheetId;
}

export async function agregarFila(fetch: Fetch, token: string, spreadsheetId: string, fila: (string | number)[]): Promise<void> {
  const url = `${SHEETS_URL}/${encodeURIComponent(spreadsheetId)}/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
  const r = await fetch(url, { method: 'POST', headers: autorizado(token), body: JSON.stringify({ values: [fila] }) });
  if (!r.ok) throw new Error(`Google Sheets rejected the row (HTTP ${r.status})`);
}
