import { NextRequest, NextResponse } from 'next/server';
import { exigirSuperAdmin } from '@/lib/permissoes-server';
import { ajustarSaldo, avisarPrenda, lerSaldo, movimentosSaldo, ErroBeneficio } from '@/lib/beneficios-server';

export const dynamic = 'force-dynamic';

// Saldo de prenda de um utilizador (ex.: funcionários). Só o administrador geral.

// GET ?uid= → saldo e últimos movimentos
export async function GET(req: NextRequest) {
  const auth = await exigirSuperAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const uid = req.nextUrl.searchParams.get('uid') || '';
  if (!uid) return NextResponse.json({ error: 'uid em falta' }, { status: 400 });
  const [saldo, movimentos] = await Promise.all([lerSaldo(uid), movimentosSaldo(uid)]);
  return NextResponse.json({ saldo, movimentos });
}

// POST { uid, valor, motivo } → valor > 0 dá prenda; valor < 0 retira (correcção)
export async function POST(req: NextRequest) {
  const auth = await exigirSuperAdmin(req);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await req.json();
    const uid = typeof body?.uid === 'string' ? body.uid : '';
    const valor = Math.round(Number(body?.valor) * 100) / 100;
    const motivo = String(body?.motivo ?? '').trim();
    if (!uid) return NextResponse.json({ error: 'uid em falta' }, { status: 400 });

    const saldo = await ajustarSaldo(uid, valor, motivo, auth.uid);
    if (valor > 0) await avisarPrenda(uid, valor, saldo, motivo).catch(e => console.error('[prendas] aviso', e));
    return NextResponse.json({ ok: true, saldo });
  } catch (err) {
    if (err instanceof ErroBeneficio) return NextResponse.json({ error: err.message }, { status: err.http });
    console.error('[prendas] erro', err);
    return NextResponse.json({ error: 'Não foi possível actualizar o saldo.' }, { status: 500 });
  }
}
