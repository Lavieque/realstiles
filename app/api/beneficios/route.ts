import { NextRequest, NextResponse } from 'next/server';
import { autenticar } from '@/lib/permissoes-server';
import { avaliarVoucher, avisarVoucherEmitido, lerSaldo } from '@/lib/beneficios-server';
import type { Beneficios } from '@/lib/beneficios';

export const dynamic = 'force-dynamic';

// Voucher de fidelidade e saldo de prenda do cliente com sessão. Avalia o
// voucher de caminho: se já tinha direito e ainda não o recebeu, emite-o.
export async function GET(req: NextRequest) {
  const caller = await autenticar(req);
  if (caller instanceof NextResponse) return caller;

  try {
    const [{ voucher, novo }, saldo] = await Promise.all([avaliarVoucher(caller.uid), lerSaldo(caller.uid)]);
    if (novo) await avisarVoucherEmitido(caller.uid, novo).catch(e => console.error('[beneficios] aviso', e));
    const resposta: Beneficios = { voucher, saldo };
    return NextResponse.json(resposta);
  } catch (err) {
    console.error('[beneficios] erro', err);
    return NextResponse.json({ error: 'Não foi possível ler os benefícios.' }, { status: 500 });
  }
}
