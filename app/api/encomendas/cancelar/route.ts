import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { autenticar } from '@/lib/permissoes-server';
import { adminDb } from '@/lib/firebase-admin';
import { sincronizarBeneficios } from '@/lib/beneficios-server';
import { sincronizarVendas } from '@/lib/vendas-server';

export const dynamic = 'force-dynamic';

// O cliente cancela uma encomenda sua ainda pendente. Passa pelo servidor
// para devolver logo o voucher e o saldo de prenda usados nela.
export async function POST(req: NextRequest) {
  const caller = await autenticar(req);
  if (caller instanceof NextResponse) return caller;

  try {
    const { encomenda_id } = await req.json();
    if (typeof encomenda_id !== 'string' || !encomenda_id) {
      return NextResponse.json({ error: 'encomenda_id em falta' }, { status: 400 });
    }
    const ref = adminDb.collection('encomendas').doc(encomenda_id);

    const erro = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const enc = snap.data();
      if (!enc || enc.cliente_id !== caller.uid) return 'Encomenda não encontrada';
      if (enc.estado === 'cancelada') return null;
      if (enc.estado !== 'pendente' || enc.pagamento_estado === 'pago') {
        return 'Esta encomenda já não pode ser cancelada. Fala connosco.';
      }
      tx.update(ref, { estado: 'cancelada', actualizado_em: FieldValue.serverTimestamp() });
      return null;
    });
    if (erro) return NextResponse.json({ error: erro }, { status: erro.startsWith('Encomenda') ? 404 : 409 });

    await sincronizarBeneficios(encomenda_id);
    await sincronizarVendas(encomenda_id).catch(e => console.error('[cancelar] vendas', e));
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[cancelar] erro', err);
    return NextResponse.json({ error: 'Não foi possível cancelar a encomenda.' }, { status: 500 });
  }
}
