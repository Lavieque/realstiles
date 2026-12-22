'use client';
import { useEffect, useState } from 'react';
import { Gift, Ticket } from 'lucide-react';
import { obterBeneficios } from '@/lib/beneficios-cliente';
import { VOUCHER_JANELA_MESES } from '@/lib/beneficios';
import type { Beneficios } from '@/lib/beneficios';

const dataLonga = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-MZ', { day: '2-digit', month: 'long', year: 'numeric' });

// Cartão da conta: progresso para o voucher de fidelidade, vouchers por usar
// e saldo de prenda (este só aparece a quem o tiver).
export default function BeneficiosConta() {
  const [b, setB] = useState<Beneficios | null>(null);

  useEffect(() => { obterBeneficios().then(setB); }, []);
  if (!b) return null;

  const { voucher, saldo } = b;
  const pct = Math.min(100, Math.round((voucher.progresso / voucher.meta) * 100));
  const falta = Math.max(0, voucher.meta - voucher.progresso);

  return (
    <section className="beneficios-conta" aria-label="Vouchers e saldo">
      <div className="beneficio-cartao">
        <p className="beneficio-titulo"><Ticket size={16} strokeWidth={1.5} /> Voucher de fidelidade</p>
        {voucher.disponiveis.length > 0 ? (
          <>
            <p className="beneficio-valor">{voucher.disponiveis[0].valor} MZN</p>
            <p className="beneficio-nota">
              Para usar no checkout até {dataLonga(voucher.disponiveis[0].expira_em)}.
            </p>
          </>
        ) : voucher.proximo_a_partir_de ? (
          <p className="beneficio-nota">
            Já recebeste o voucher deste período. O próximo pode ser ganho a partir de {dataLonga(voucher.proximo_a_partir_de)}.
          </p>
        ) : (
          <>
            <div className="beneficio-barra" role="progressbar" aria-valuemin={0} aria-valuemax={voucher.meta} aria-valuenow={voucher.progresso}>
              <span style={{ width: `${pct}%` }} />
            </div>
            <p className="beneficio-nota">
              <strong>{voucher.progresso.toFixed(0)} / {voucher.meta} MZN</strong> em compras entregues nos últimos {VOUCHER_JANELA_MESES} meses.
              {' '}Faltam {falta.toFixed(0)} MZN para ganhares {voucher.valor} MZN de desconto.
            </p>
          </>
        )}
      </div>
      {saldo > 0 && (
        <div className="beneficio-cartao">
          <p className="beneficio-titulo"><Gift size={16} strokeWidth={1.5} /> Saldo de prenda</p>
          <p className="beneficio-valor">{saldo.toFixed(2)} MZN</p>
          <p className="beneficio-nota">Escolhe &quot;Usar saldo&quot; no checkout. Não expira.</p>
        </div>
      )}
    </section>
  );
}
