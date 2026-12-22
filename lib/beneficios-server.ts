import { FieldValue, Timestamp, type Transaction, type DocumentData, type DocumentReference } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from './firebase-admin';
import { configEmail, enviarEmails, wrap, esc } from './email';
import {
  VOUCHER_META, VOUCHER_VALOR, VOUCHER_JANELA_MESES, VOUCHER_VALIDADE_MESES,
  somarMeses, arred, valorQueConta,
} from './beneficios';
import type { Beneficios, EstadoVoucher, VoucherResumo, MovimentoSaldo, TipoMovimentoSaldo } from './beneficios';

// Voucher de fidelidade e saldo de prenda, do lado do servidor. As colecções
// `vouchers` e `saldos` só são escritas aqui (Admin SDK): as firestore.rules
// deixam o cliente apenas ler as suas.

export const COL_VOUCHERS = 'vouchers';
export const COL_SALDOS = 'saldos';

export class ErroBeneficio extends Error {
  constructor(message: string, readonly http = 400) {
    super(message);
  }
}

type Marca = { toMillis?: () => number } | null | undefined;
const ms = (v: unknown): number | null => (v as Marca)?.toMillis?.() ?? null;
const iso = (v: unknown): string => {
  const m = ms(v);
  return m === null ? '' : new Date(m).toISOString();
};

function resumoVoucher(id: string, v: DocumentData): VoucherResumo {
  return {
    id,
    valor: Number(v.valor) || 0,
    estado: v.estado as EstadoVoucher,
    emitido_em: iso(v.emitido_em),
    expira_em: iso(v.expira_em),
    ...(v.encomenda_uso_id ? { encomenda_uso_id: String(v.encomenda_uso_id) } : {}),
  };
}

// Data em que a encomenda foi entregue. As entregues antes de existir
// `data_entrega` usam a última actualização, que foi a passagem a entregue.
function dataEntrega(enc: DocumentData): number | null {
  return ms(enc.data_entrega) ?? ms(enc.actualizado_em) ?? ms(enc.criado_em);
}

// ── Voucher de fidelidade ───────────────────────────────────────────

// Avalia o voucher do cliente e emite-o se já tiver direito. Idempotente e
// numa transacção: chamadas em paralelo (admin a marcar entregue e cliente a
// abrir a conta) não emitem dois. De caminho, marca os expirados.
export async function avaliarVoucher(uid: string): Promise<{ voucher: Beneficios['voucher']; novo: VoucherResumo | null }> {
  const vouchersQ = adminDb.collection(COL_VOUCHERS).where('cliente_id', '==', uid);
  const encomendasQ = adminDb.collection('encomendas').where('cliente_id', '==', uid);

  return adminDb.runTransaction(async (tx) => {
    const [vouchersSnap, encSnap] = await Promise.all([tx.get(vouchersQ), tx.get(encomendasQ)]);
    const agora = Date.now();

    // Expira os disponíveis fora de prazo
    const vouchers = vouchersSnap.docs.map(d => ({ id: d.id, ref: d.ref, data: { ...d.data() } }));
    for (const v of vouchers) {
      const expira = ms(v.data.expira_em);
      if (v.data.estado === 'disponivel' && expira !== null && expira <= agora) {
        tx.update(v.ref, { estado: 'expirado', actualizado_em: FieldValue.serverTimestamp() });
        v.data.estado = 'expirado';
      }
    }

    // Um por período: conta a partir do último emitido
    const ultimo = Math.max(0, ...vouchers.map(v => ms(v.data.emitido_em) ?? 0));
    const proximoEm = ultimo ? somarMeses(new Date(ultimo), VOUCHER_JANELA_MESES).getTime() : 0;
    const inicioJanela = Math.max(somarMeses(new Date(agora), -VOUCHER_JANELA_MESES).getTime(), ultimo);

    const contam = encSnap.docs
      .map(d => ({ id: d.id, data: d.data() }))
      .filter(e => e.data.estado === 'entregue')
      .filter(e => {
        const entregue = dataEntrega(e.data);
        // Só as entregues depois do último voucher: as que lhe deram origem não voltam a contar
        return entregue !== null && entregue >= inicioJanela && entregue > ultimo;
      });
    const progresso = arred(contam.reduce((s, e) => s + valorQueConta(e.data), 0));

    let novo: VoucherResumo | null = null;
    if (agora >= proximoEm && progresso >= VOUCHER_META) {
      const ref = adminDb.collection(COL_VOUCHERS).doc();
      const emitido = new Date(agora);
      const dados = {
        cliente_id: uid,
        valor: VOUCHER_VALOR,
        estado: 'disponivel',
        emitido_em: Timestamp.fromDate(emitido),
        expira_em: Timestamp.fromDate(somarMeses(emitido, VOUCHER_VALIDADE_MESES)),
        encomendas_base: contam.map(e => e.id),
        valor_base: progresso,
        criado_em: FieldValue.serverTimestamp(),
      };
      tx.set(ref, dados);
      novo = resumoVoucher(ref.id, dados);
      vouchers.push({ id: ref.id, ref, data: dados });
    }

    const emitidoAgora = !!novo;
    const ultimoFinal = emitidoAgora ? agora : ultimo;
    return {
      voucher: {
        meta: VOUCHER_META,
        valor: VOUCHER_VALOR,
        progresso: emitidoAgora ? 0 : progresso,
        proximo_a_partir_de: ultimoFinal && agora < somarMeses(new Date(ultimoFinal), VOUCHER_JANELA_MESES).getTime()
          ? somarMeses(new Date(ultimoFinal), VOUCHER_JANELA_MESES).toISOString()
          : null,
        disponiveis: vouchers
          .filter(v => v.data.estado === 'disponivel')
          .map(v => resumoVoucher(v.id, v.data))
          .sort((a, b) => a.expira_em.localeCompare(b.expira_em)),
      },
      novo,
    };
  });
}

// ── Saldo de prenda ─────────────────────────────────────────────────

export async function lerSaldo(uid: string): Promise<number> {
  const snap = await adminDb.collection(COL_SALDOS).doc(uid).get();
  return arred(Number(snap.data()?.saldo) || 0);
}

export async function movimentosSaldo(uid: string, max = 50): Promise<MovimentoSaldo[]> {
  const snap = await adminDb.collection(COL_SALDOS).doc(uid).collection('movimentos')
    .orderBy('criado_em', 'desc').limit(max).get();
  return snap.docs.map(d => {
    const m = d.data();
    return {
      id: d.id,
      tipo: m.tipo as TipoMovimentoSaldo,
      valor: Number(m.valor) || 0,
      saldo_apos: Number(m.saldo_apos) || 0,
      ...(m.motivo ? { motivo: String(m.motivo) } : {}),
      ...(m.encomenda_id ? { encomenda_id: String(m.encomenda_id) } : {}),
      criado_em: iso(m.criado_em),
    };
  });
}

// Escreve um movimento e o novo saldo dentro de uma transacção já com as
// leituras feitas (`saldoActual` lido antes de qualquer escrita).
function escreverMovimento(
  tx: Transaction,
  uid: string,
  saldoActual: number,
  mov: { tipo: TipoMovimentoSaldo; valor: number; motivo?: string; encomenda_id?: string; admin_uid?: string },
): number {
  const saldoRef = adminDb.collection(COL_SALDOS).doc(uid);
  const novo = arred(saldoActual + mov.valor);
  tx.set(saldoRef, { saldo: novo, actualizado_em: FieldValue.serverTimestamp() }, { merge: true });
  tx.set(saldoRef.collection('movimentos').doc(), {
    tipo: mov.tipo,
    valor: arred(mov.valor),
    saldo_apos: novo,
    ...(mov.motivo ? { motivo: mov.motivo } : {}),
    ...(mov.encomenda_id ? { encomenda_id: mov.encomenda_id } : {}),
    ...(mov.admin_uid ? { admin_uid: mov.admin_uid } : {}),
    criado_em: FieldValue.serverTimestamp(),
  });
  return novo;
}

// Prenda (valor > 0) ou correcção (valor < 0) dada pelo administrador geral
export async function ajustarSaldo(uid: string, valor: number, motivo: string, adminUid: string): Promise<number> {
  if (!Number.isFinite(valor) || valor === 0) throw new ErroBeneficio('Valor inválido');
  if (Math.abs(valor) > 1_000_000) throw new ErroBeneficio('Valor demasiado alto');

  const cliente = await adminDb.collection('clientes').doc(uid).get();
  if (!cliente.exists) throw new ErroBeneficio('Utilizador não encontrado', 404);
  // Prendas só para administradores gerais ou quem tem role (ex.: "Funcionário", uma role sem menus).
  // Retirar continua possível, para corrigir um saldo depois de tirar a role.
  if (valor > 0 && cliente.data()?.admin !== true) {
    const role = cliente.data()?.role;
    const existe = typeof role === 'string' && role
      && (await adminDb.collection('roles').doc(role).get()).exists;
    if (!existe) throw new ErroBeneficio('Só se dão prendas a administradores ou utilizadores com role (ex.: Funcionário).', 403);
  }

  const saldoRef = adminDb.collection(COL_SALDOS).doc(uid);
  return adminDb.runTransaction(async (tx) => {
    const actual = Number((await tx.get(saldoRef)).data()?.saldo) || 0;
    if (actual + valor < -0.001) {
      throw new ErroBeneficio(`Não podes retirar mais do que o saldo actual (${actual.toFixed(2)} MZN)`);
    }
    return escreverMovimento(tx, uid, actual, {
      tipo: valor > 0 ? 'prenda' : 'retirada',
      valor,
      motivo: motivo.slice(0, 200),
      admin_uid: adminUid,
    });
  });
}

// ── Aplicação na encomenda ──────────────────────────────────────────

export interface AplicacaoBeneficios {
  voucher_id?: string;
  desconto_voucher: number;
  saldo_usado: number;
  total: number;
}

// Lê, dentro da transacção que cria a encomenda, o voucher e o saldo a usar.
// Devolve os valores e a função que faz as escritas (as transacções do
// Firestore exigem todas as leituras antes de qualquer escrita).
export async function prepararBeneficios(
  tx: Transaction,
  uid: string,
  opcoes: { usar_voucher: boolean; usar_saldo: boolean },
  valores: { subtotal: number; total: number },
): Promise<{ aplicacao: AplicacaoBeneficios; escrever: (encomendaId: string) => void }> {
  let voucher: { id: string; ref: DocumentReference } | null = null;
  let saldoActual = 0;

  if (opcoes.usar_voucher) {
    const snap = await tx.get(adminDb.collection(COL_VOUCHERS).where('cliente_id', '==', uid));
    const agora = Date.now();
    const disponiveis = snap.docs
      .filter(d => d.data().estado === 'disponivel' && (ms(d.data().expira_em) ?? 0) > agora)
      .sort((a, b) => (ms(a.data().expira_em) ?? 0) - (ms(b.data().expira_em) ?? 0));
    if (!disponiveis.length) {
      const reservado = snap.docs.find(d => d.data().estado === 'reservado');
      throw new ErroBeneficio(reservado
        ? 'O teu voucher está reservado numa encomenda pendente. Paga-a ou cancela-a para o voltares a usar.'
        : 'Não tens nenhum voucher disponível.', 409);
    }
    voucher = { id: disponiveis[0].id, ref: disponiveis[0].ref };
  }
  if (opcoes.usar_saldo) {
    saldoActual = Number((await tx.get(adminDb.collection(COL_SALDOS).doc(uid))).data()?.saldo) || 0;
    if (saldoActual <= 0) throw new ErroBeneficio('Não tens saldo de prenda disponível.', 409);
  }

  // Primeiro o voucher (só sobre os artigos), depois o saldo (sobre o resto, entrega incluída)
  const desconto_voucher = voucher ? arred(Math.min(VOUCHER_VALOR, valores.subtotal)) : 0;
  const restante = arred(valores.total - desconto_voucher);
  const saldo_usado = opcoes.usar_saldo ? arred(Math.min(saldoActual, restante)) : 0;
  const total = Math.max(0, arred(restante - saldo_usado));

  return {
    aplicacao: { ...(voucher ? { voucher_id: voucher.id } : {}), desconto_voucher, saldo_usado, total },
    escrever: (encomendaId: string) => {
      if (voucher) {
        tx.update(voucher.ref, {
          estado: total === 0 ? 'usado' : 'reservado',
          encomenda_uso_id: encomendaId,
          actualizado_em: FieldValue.serverTimestamp(),
        });
      }
      if (saldo_usado > 0) {
        escreverMovimento(tx, uid, saldoActual, { tipo: 'uso', valor: -saldo_usado, encomenda_id: encomendaId });
      }
    },
  };
}

// Alinha o voucher e o saldo com o estado da encomenda. Idempotente, como
// sincronizarVendas: chamar depois de qualquer mudança de estado ou pagamento.
//  - cancelada → devolve o voucher e o saldo (uma só vez: `beneficios_devolvidos`)
//  - reactivada depois de devolvida → volta a gastá-los
//  - paga ou confirmada → voucher reservado passa a usado
export async function sincronizarBeneficios(encomendaId: string): Promise<'devolvidos' | 'reaplicados' | 'usado' | 'sem_alteracao'> {
  const encRef = adminDb.collection('encomendas').doc(encomendaId);

  return adminDb.runTransaction(async (tx) => {
    const encSnap = await tx.get(encRef);
    if (!encSnap.exists) return 'sem_alteracao';
    const enc = encSnap.data()!;
    const uid = String(enc.cliente_id || '');
    const saldoUsado = Number(enc.saldo_usado) || 0;
    if (!uid || (!enc.voucher_id && saldoUsado <= 0)) return 'sem_alteracao';

    const voucherRef = enc.voucher_id ? adminDb.collection(COL_VOUCHERS).doc(String(enc.voucher_id)) : null;
    const saldoRef = adminDb.collection(COL_SALDOS).doc(uid);
    const [voucherSnap, saldoSnap] = await Promise.all([
      voucherRef ? tx.get(voucherRef) : Promise.resolve(null),
      saldoUsado > 0 ? tx.get(saldoRef) : Promise.resolve(null),
    ]);
    const voucher = voucherSnap?.exists ? voucherSnap.data()! : null;
    const saldoActual = Number(saldoSnap?.data()?.saldo) || 0;
    const devolvidos = enc.beneficios_devolvidos === true;
    const cancelada = enc.estado === 'cancelada';
    const agora = Date.now();

    if (cancelada && !devolvidos) {
      if (voucherRef && voucher && voucher.encomenda_uso_id === encomendaId && voucher.estado !== 'disponivel') {
        const expirou = (ms(voucher.expira_em) ?? 0) <= agora;
        tx.update(voucherRef, {
          estado: expirou ? 'expirado' : 'disponivel',
          encomenda_uso_id: FieldValue.delete(),
          actualizado_em: FieldValue.serverTimestamp(),
        });
      }
      if (saldoUsado > 0) {
        escreverMovimento(tx, uid, saldoActual, { tipo: 'devolucao', valor: saldoUsado, encomenda_id: encomendaId, motivo: 'Encomenda cancelada' });
      }
      tx.update(encRef, { beneficios_devolvidos: true });
      return 'devolvidos';
    }

    if (!cancelada && devolvidos) {
      const pago = enc.pagamento_estado === 'pago' || enc.estado !== 'pendente';
      // O voucher pode já ter sido usado noutra encomenda ou ter expirado:
      // nesse caso a encomenda fica com o desconto que já tinha.
      if (voucherRef && voucher && voucher.estado === 'disponivel') {
        tx.update(voucherRef, {
          estado: pago ? 'usado' : 'reservado',
          encomenda_uso_id: encomendaId,
          actualizado_em: FieldValue.serverTimestamp(),
        });
      }
      if (saldoUsado > 0) {
        escreverMovimento(tx, uid, saldoActual, { tipo: 'uso', valor: -saldoUsado, encomenda_id: encomendaId, motivo: 'Encomenda reactivada' });
      }
      tx.update(encRef, { beneficios_devolvidos: false });
      return 'reaplicados';
    }

    const paga = enc.pagamento_estado === 'pago' || ['confirmada', 'enviada', 'entregue'].includes(enc.estado);
    if (paga && voucherRef && voucher?.estado === 'reservado' && voucher.encomenda_uso_id === encomendaId) {
      tx.update(voucherRef, { estado: 'usado', actualizado_em: FieldValue.serverTimestamp() });
      return 'usado';
    }
    return 'sem_alteracao';
  });
}

// ── Avisos ao cliente ───────────────────────────────────────────────

const soDigitos = (v: string) => v.replace(/\D/g, '');

// Avisa pelo canal que o cliente escolheu. Usa só contactos de confiança: o
// email da conta (Auth) e o telefone provado (login WhatsApp ou verificado).
async function avisarCliente(uid: string, aviso: { assunto: string; html: string; whatsapp: string }) {
  const perfil = (await adminDb.collection('clientes').doc(uid).get()).data() || {};
  const telefone = uid.startsWith('wa_') ? soDigitos(uid.slice(3)) : soDigitos(String(perfil.telefone_verificado || ''));
  let email = '';
  try {
    email = (await adminAuth.getUser(uid)).email || '';
  } catch { /* conta sem email ou já apagada */ }

  const porWhatsApp = perfil.notif_canal === 'whatsapp' || !email;
  const key = process.env.NOTIFY_API_KEY;
  if (porWhatsApp && telefone && key) {
    try {
      await fetch(`${process.env.NOTIFY_API_URL || 'http://localhost:3010'}/messages/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ telefone, mensagem: aviso.whatsapp }),
      });
    } catch (e) {
      console.error('[beneficios] whatsapp', e);
    }
    return;
  }
  if (email) {
    const cfg = configEmail();
    const erros = await enviarEmails([{
      from: `${cfg.LOJA_NOME} <${cfg.FROM_NOREPLY}>`,
      to: [email],
      subject: aviso.assunto,
      html: wrap(cfg.LOJA_NOME, cfg.LOJA_URL, aviso.html),
    }]);
    if (erros.length) console.error('[beneficios] email', erros);
  }
}

export async function avisarVoucherEmitido(uid: string, v: VoucherResumo) {
  const { LOJA_URL } = configEmail();
  const validade = new Date(v.expira_em).toLocaleDateString('pt-MZ', { day: '2-digit', month: 'long', year: 'numeric' });
  await avisarCliente(uid, {
    assunto: `🎁 Ganhaste um voucher de ${v.valor} MZN`,
    html: `
    <h2 style="margin-top:0;">🎁 Ganhaste um voucher de ${v.valor} MZN</h2>
    <p style="font-size:14px;line-height:1.7;">Obrigado por comprares connosco. As tuas compras chegaram a ${VOUCHER_META} MZN e oferecemos-te um desconto de <strong>${v.valor} MZN</strong> na próxima encomenda.</p>
    <p style="font-size:14px;line-height:1.7;">Usa-o no checkout até <strong>${esc(validade)}</strong>.</p>
    <div style="margin-top:24px;text-align:center;">
      <a href="${LOJA_URL}/loja" style="display:inline-block;background:#0d1347;color:white;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;">Ir à loja</a>
    </div>`,
    whatsapp: `🎁 *Ganhaste um voucher de ${v.valor} MZN!*\n\nAs tuas compras chegaram a ${VOUCHER_META} MZN. Usa o desconto no checkout até ${validade}.\n\n${LOJA_URL.replace(/^https?:\/\//, '')}/loja`,
  });
}

export async function avisarPrenda(uid: string, valor: number, saldo: number, motivo: string) {
  const { LOJA_URL } = configEmail();
  await avisarCliente(uid, {
    assunto: `🎁 Recebeste ${valor.toFixed(2)} MZN para gastar na loja`,
    html: `
    <h2 style="margin-top:0;">🎁 Recebeste uma prenda</h2>
    <p style="font-size:14px;line-height:1.7;">Foram adicionados <strong>${valor.toFixed(2)} MZN</strong> ao teu saldo${motivo ? ` (${esc(motivo)})` : ''}. O teu saldo é agora <strong>${saldo.toFixed(2)} MZN</strong>.</p>
    <p style="font-size:14px;line-height:1.7;">Escolhe "Usar saldo" no checkout. O saldo não expira.</p>
    <div style="margin-top:24px;text-align:center;">
      <a href="${LOJA_URL}/loja" style="display:inline-block;background:#0d1347;color:white;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;">Ir à loja</a>
    </div>`,
    whatsapp: `🎁 *Recebeste uma prenda!*\n\nForam adicionados ${valor.toFixed(2)} MZN ao teu saldo. Saldo actual: ${saldo.toFixed(2)} MZN.\n\nUsa-o no checkout: ${LOJA_URL.replace(/^https?:\/\//, '')}/loja`,
  });
}
