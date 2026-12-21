import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { exigirPermissao } from '@/lib/permissoes-server';
import { adminDb } from '@/lib/firebase-admin';
import { sincronizarVendas } from '@/lib/vendas-server';
import { avaliarVoucher, avisarVoucherEmitido, sincronizarBeneficios } from '@/lib/beneficios-server';

export const dynamic = 'force-dynamic';

const ESTADOS = new Set(['pendente', 'confirmada', 'enviada', 'entregue', 'cancelada']);

// Mudança de estado de uma encomenda pelo admin. No servidor para, de uma
// vez: gravar a data de entrega, manter o contador de vendas, devolver ou
// voltar a gastar o voucher e o saldo, e emitir o voucher de fidelidade
// quando a entrega faz o cliente chegar à meta.
export async function POST(req: NextRequest) {
  const auth = await exigirPermissao(req, 'encomendas');
  if (auth instanceof NextResponse) return auth;

  try {
    const { encomenda_id, estado, notas_admin } = await req.json();
    if (typeof encomenda_id !== 'string' || !encomenda_id || !ESTADOS.has(estado)) {
      return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 });
    }
    const ref = adminDb.collection('encomendas').doc(encomenda_id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: 'Encomenda não encontrada' }, { status: 404 });
    const anterior = snap.data()!;

    await ref.update({
      estado,
      ...(typeof notas_admin === 'string' ? { notas_admin: notas_admin.slice(0, 2000) } : {}),
      ...(estado === 'entregue' && anterior.estado !== 'entregue' ? { data_entrega: FieldValue.serverTimestamp() } : {}),
      actualizado_em: FieldValue.serverTimestamp(),
    });

    await sincronizarVendas(encomenda_id).catch(e => console.error('[estado] vendas', e));
    await sincronizarBeneficios(encomenda_id);

    // Entregue: pode ter feito o cliente chegar aos 1000 MZN
    let novo_voucher = null;
    const uid = String(anterior.cliente_id || '');
    if (estado === 'entregue' && uid) {
      const { novo } = await avaliarVoucher(uid);
      if (novo) {
        novo_voucher = novo;
        await avisarVoucherEmitido(uid, novo).catch(e => console.error('[estado] aviso voucher', e));
      }
    }

    return NextResponse.json({ ok: true, novo_voucher });
  } catch (err) {
    console.error('[estado] erro', err);
    return NextResponse.json({ error: 'Não foi possível actualizar o estado.' }, { status: 500 });
  }
}
