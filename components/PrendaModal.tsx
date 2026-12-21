'use client';
import { useEffect, useState } from 'react';
import { Gift, X } from 'lucide-react';
import { apiFetch } from '@/lib/api-fetch';
import { mostrarToast } from '@/components/Toast';
import type { MovimentoSaldo } from '@/lib/beneficios';

const TIPOS: Record<MovimentoSaldo['tipo'], string> = {
  prenda: 'Prenda',
  retirada: 'Retirado pelo admin',
  uso: 'Usado numa encomenda',
  devolucao: 'Devolvido (cancelada)',
};

const dataCurta = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('pt-MZ', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

// Saldo de prenda de um utilizador (ex.: funcionário): dar, retirar e ver o
// histórico. Só o administrador geral chega aqui (/api/admin/prendas confirma).
export default function PrendaModal({ cliente, onFechar }: {
  cliente: { id: string; nome?: string; email?: string } | null;
  onFechar: () => void;
}) {
  const [saldo, setSaldo] = useState<number | null>(null);
  const [movimentos, setMovimentos] = useState<MovimentoSaldo[]>([]);
  const [valor, setValor] = useState('');
  const [motivo, setMotivo] = useState('');
  const [retirar, setRetirar] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const carregar = async (uid: string) => {
    const res = await apiFetch(`/api/admin/prendas?uid=${encodeURIComponent(uid)}`);
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) { mostrarToast(dados?.error || 'Erro ao ler o saldo', 'error'); return; }
    setSaldo(dados.saldo);
    setMovimentos(dados.movimentos || []);
  };

  useEffect(() => {
    setSaldo(null); setMovimentos([]); setValor(''); setMotivo(''); setRetirar(false);
    if (cliente) carregar(cliente.id);
  }, [cliente?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliente) return;
    const v = Number(valor.replace(',', '.'));
    if (!(v > 0)) { mostrarToast('Indica um valor maior que zero', 'error'); return; }
    setSalvando(true);
    try {
      const res = await apiFetch('/api/admin/prendas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: cliente.id, valor: retirar ? -v : v, motivo }),
      });
      const dados = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(dados?.error || 'Erro ao actualizar o saldo');
      mostrarToast(retirar
        ? `Retirados ${v.toFixed(2)} MZN. Saldo: ${Number(dados.saldo).toFixed(2)} MZN`
        : `Prenda de ${v.toFixed(2)} MZN dada a ${cliente.nome || cliente.email}`, 'success');
      setValor(''); setMotivo('');
      await carregar(cliente.id);
    } catch (err) {
      mostrarToast(err instanceof Error ? err.message : 'Erro ao actualizar o saldo', 'error');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className={`modal-overlay${cliente ? ' open' : ''}`} onClick={() => !salvando && onFechar()}>
      <div className="modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="prenda-titulo">
        <div className="modal-header">
          <h2 id="prenda-titulo" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Gift size={20} strokeWidth={1.5} /> Saldo de prenda</h2>
          <button className="modal-close" onClick={onFechar} aria-label="Fechar"><X size={16} strokeWidth={1.5} /></button>
        </div>
        {cliente && (
          <>
            <p style={{ fontSize: 14, color: 'var(--gray-600)', marginBottom: 4 }}>{cliente.nome || '—'} · {cliente.email || cliente.id}</p>
            <p style={{ fontSize: 22, fontWeight: 700, marginBottom: 20 }}>
              {saldo === null ? '…' : `${saldo.toFixed(2)} MZN`}
              <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--gray-400)', marginLeft: 8 }}>disponível, não expira</span>
            </p>

            <form onSubmit={guardar}>
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <button type="button" className={`filtro-btn${!retirar ? ' active' : ''}`} onClick={() => setRetirar(false)}>Dar prenda</button>
                <button type="button" className={`filtro-btn${retirar ? ' active' : ''}`} onClick={() => setRetirar(true)}>Retirar (correcção)</button>
              </div>
              <div className="form-group">
                <label>Valor (MZN) *</label>
                <input required inputMode="decimal" value={valor} onChange={e => setValor(e.target.value)} placeholder="Ex: 2000" />
              </div>
              <div className="form-group">
                <label>Motivo</label>
                <input value={motivo} maxLength={200} onChange={e => setMotivo(e.target.value)} placeholder={retirar ? 'Ex: valor dado por engano' : 'Ex: Prenda de Natal 2026'} />
              </div>
              <button className={`btn ${retirar ? 'btn-danger' : 'btn-primary'}`} type="submit" disabled={salvando} style={{ width: '100%' }}>
                {salvando ? 'A guardar…' : retirar ? 'Retirar do saldo' : 'Dar prenda'}
              </button>
              {!retirar && <p style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 8 }}>O utilizador é avisado por email ou WhatsApp.</p>}
            </form>

            {movimentos.length > 0 && (
              <div style={{ marginTop: 24, borderTop: '1px solid var(--gray-100)', paddingTop: 12 }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>Histórico</h3>
                {movimentos.map(m => (
                  <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--gray-100)' }}>
                    <div>
                      <p style={{ fontWeight: 500 }}>{TIPOS[m.tipo] ?? m.tipo}</p>
                      <p style={{ fontSize: 12, color: 'var(--gray-400)' }}>{dataCurta(m.criado_em)}{m.motivo ? ` · ${m.motivo}` : ''}</p>
                    </div>
                    <span style={{ fontWeight: 600, whiteSpace: 'nowrap', color: m.valor >= 0 ? 'var(--green)' : 'var(--gray-800)' }}>
                      {m.valor >= 0 ? '+' : '−'}{Math.abs(m.valor).toFixed(2)} MZN
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
