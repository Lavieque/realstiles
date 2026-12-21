import { apiFetch } from './api-fetch';
import type { Beneficios } from './beneficios';

// Voucher de fidelidade e saldo de prenda do cliente com sessão (null sem
// sessão ou em erro: as páginas mostram-se sem os benefícios).
export async function obterBeneficios(): Promise<Beneficios | null> {
  try {
    const res = await apiFetch('/api/beneficios');
    if (!res.ok) return null;
    return (await res.json()) as Beneficios;
  } catch {
    return null;
  }
}
