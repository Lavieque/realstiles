// Voucher de fidelidade e saldo de prenda: regras e tipos partilhados entre
// cliente e servidor (sem dependências do Firebase).
//
// Voucher: quando o valor dos artigos das encomendas entregues nos últimos
// VOUCHER_JANELA_MESES chega a VOUCHER_META, o cliente recebe um voucher de
// VOUCHER_VALOR. No máximo um por período: depois de emitido, o contador
// recomeça e o seguinte só pode ser emitido VOUCHER_JANELA_MESES depois.
//
// Saldo de prenda: valor dado pelo administrador geral (ex.: a funcionários),
// gasto aos poucos no checkout. Não expira.

export const VOUCHER_META = 1000;
export const VOUCHER_VALOR = 50;
export const VOUCHER_JANELA_MESES = 6;
export const VOUCHER_VALIDADE_MESES = 6;

export type EstadoVoucher = 'disponivel' | 'reservado' | 'usado' | 'expirado';

export interface VoucherResumo {
  id: string;
  valor: number;
  estado: EstadoVoucher;
  emitido_em: string;
  expira_em: string;
  encomenda_uso_id?: string;
}

export type TipoMovimentoSaldo = 'prenda' | 'retirada' | 'uso' | 'devolucao';

export interface MovimentoSaldo {
  id: string;
  tipo: TipoMovimentoSaldo;
  valor: number;
  saldo_apos: number;
  motivo?: string;
  encomenda_id?: string;
  criado_em: string;
}

// Resposta de GET /api/beneficios
export interface Beneficios {
  voucher: {
    meta: number;
    valor: number;
    // Valor que já conta para o próximo voucher
    progresso: number;
    // Data a partir da qual pode ser emitido outro (um por período)
    proximo_a_partir_de: string | null;
    disponiveis: VoucherResumo[];
  };
  saldo: number;
}

export function somarMeses(d: Date, meses: number): Date {
  const r = new Date(d);
  r.setMonth(r.getMonth() + meses);
  return r;
}

export const arred = (v: number) => Math.round(v * 100) / 100;

// Valor de uma encomenda que conta para o voucher: só os artigos, sem a taxa
// de entrega, e sem o que foi pago com voucher ou saldo de prenda.
export function valorQueConta(enc: { subtotal?: number; desconto_voucher?: number; saldo_usado?: number }): number {
  const subtotal = Number(enc.subtotal) || 0;
  const desconto = Number(enc.desconto_voucher) || 0;
  const saldo = Number(enc.saldo_usado) || 0;
  return Math.max(0, arred(subtotal - desconto - saldo));
}

export function formatarMZN(v: number): string {
  return `${v.toFixed(2)} MZN`;
}
