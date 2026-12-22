'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Package, Mail, MapPin, Phone, FileText, Download, CreditCard, Copy, RefreshCw } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { getTodasEncomendas, getEncomenda, actualizarEstado, mudarEstadoAdmin, badgeEstadoClass, badgeEstadoLabel, formatarData, referenciaEncomenda, FORMAS_ENTREGA, textoTaxaEntrega } from '@/lib/encomendas';
import { mostrarToast } from '@/components/Toast';
import { correspondePesquisa } from '@/lib/pesquisa';
import type { Encomenda, EstadoEncomenda } from '@/lib/encomendas';
import { apiFetch } from '@/lib/api-fetch';

const ESTADOS: EstadoEncomenda[] = ['pendente', 'confirmada', 'enviada', 'entregue', 'cancelada'];

// 'paysuite' já não é oferecida; fica nos mapas para as encomendas antigas
// continuarem a mostrar um nome legível em vez do identificador cru.
const METODOS_PAGAMENTO: Record<string, string> = {
  mpesa: 'M-Pesa', emola: 'e-Mola', mkesh: 'mKesh', cartao: 'Cartão', paysuite: 'PaySuite',
  saldo: 'Voucher e saldo de prenda',
};

const GATEWAYS_PAGAMENTO: Record<string, string> = {
  zumbopay: 'ZumboPay', clicpay: 'ClicPay', paysuite: 'PaySuite',
};

interface TentativaPagamento {
  reference: string;
  gateway: string;
  metodo?: string;
  estado_local: string;
  estado_gateway: string | null;
}

export default function AdminEncomendasPage() {
  const searchParams = useSearchParams();
  const idParam = searchParams.get('id');

  const [encomendas, setEncomendas] = useState<Encomenda[]>([]);
  const [seleccionada, setSeleccionada] = useState<Encomenda | null>(null);
  const [loading, setLoading] = useState(true);
  const [filtro, setFiltro] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<EstadoEncomenda | ''>('');
  const [notas, setNotas] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [tentativas, setTentativas] = useState<TentativaPagamento[] | null>(null);

  useEffect(() => { setTentativas(null); }, [seleccionada?.id]);

  const verificarPagamento = async () => {
    if (!seleccionada) return;
    setVerificando(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/pagamentos/estado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
        body: JSON.stringify({ encomenda_id: seleccionada.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao verificar');
      setTentativas(data.tentativas);
      if (data.pago) {
        const fresca = await getEncomenda(seleccionada.id);
        if (fresca) {
          setEncomendas(enc => enc.map(e => e.id === fresca.id ? fresca : e));
          setSeleccionada(fresca);
        }
        mostrarToast('Pagamento confirmado', 'success');
      } else {
        mostrarToast(data.tentativas.length ? 'Ainda sem pagamento confirmado' : 'Sem tentativas de pagamento online', 'info');
      }
    } catch (err) {
      mostrarToast(err instanceof Error ? err.message : 'Erro ao verificar', 'error');
    } finally {
      setVerificando(false);
    }
  };

  useEffect(() => {
    getTodasEncomendas(null, null).then(enc => { setEncomendas(enc); setLoading(false); });
  }, []);

  useEffect(() => {
    if (idParam && encomendas.length) {
      const enc = encomendas.find(e => e.id === idParam) || null;
      setSeleccionada(enc);
      if (enc) setNotas(enc.notas_admin || '');
    }
  }, [idParam, encomendas]);

  const handleEstado = async (id: string, estado: EstadoEncomenda) => {
    setSalvando(true);
    try {
      // No servidor: data de entrega, contador de vendas, voucher e saldo
      const { novo_voucher } = await mudarEstadoAdmin(id, estado, notas);
      setEncomendas(enc => enc.map(e => e.id === id ? { ...e, estado } : e));
      setSeleccionada(s => s ? { ...s, estado } : s);
      mostrarToast(novo_voucher
        ? `Estado actualizado. O cliente ganhou um voucher de ${novo_voucher.valor} MZN.`
        : 'Estado actualizado', 'success');
      if (seleccionada?.notif_canal === 'whatsapp') {
        const tel = seleccionada.cliente_id?.startsWith('wa_')
          ? seleccionada.cliente_id.replace('wa_', '')
          : (seleccionada.telefone_contacto || '').replace(/\D/g, '');
        if (tel) {
          const icones: Record<string, string> = { confirmada: '✅', enviada: '🚚', entregue: '📦', cancelada: '❌' };
          const msgs: Record<string, string> = {
            confirmada: 'foi confirmada e está a ser preparada',
            enviada: 'foi enviada e está a caminho!',
            entregue: 'foi entregue. Obrigado pela tua compra!',
            cancelada: 'foi cancelada. Contacta-nos se precisares de ajuda.',
          };
          const mensagem = `${icones[estado] || '📦'} *Encomenda ${referenciaEncomenda(seleccionada)}*\n\nA tua encomenda ${msgs[estado] || `foi actualizada para ${estado}`}.\n\nVer detalhes: realstiles.co.mz/encomenda/${id}`;
          apiFetch('/api/notify/messages/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ telefone: tel, mensagem }),
          }).catch(() => {});
        }
      } else if (seleccionada?.cliente_email) {
        apiFetch('/api/send-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tipo: 'estado_encomenda',
            encomenda_id: id,
            cliente_email: seleccionada.cliente_email,
            estado,
            notas: notas || undefined,
          }),
        }).catch(() => {});
      }
    } catch (err) {
      mostrarToast(err instanceof Error ? err.message : 'Erro ao actualizar', 'error');
    } finally {
      setSalvando(false);
    }
  };

  const handleNotas = async () => {
    if (!seleccionada) return;
    setSalvando(true);
    try {
      await actualizarEstado(seleccionada.id, seleccionada.estado as EstadoEncomenda, notas);
      mostrarToast('Notas guardadas', 'success');
    } finally {
      setSalvando(false);
    }
  };

  const filtradas = encomendas.filter(e => {
    if (filtroEstado && e.estado !== filtroEstado) return false;
    return correspondePesquisa(filtro, [
      e.id, referenciaEncomenda(e), e.numero_sequencial, e.cliente_nome, e.cliente_email, e.cliente_id,
      e.telefone_contacto, e.morada_entrega, e.cidade_entrega, e.pagamento_ref, e.notas,
      badgeEstadoLabel(e.estado as EstadoEncomenda), e.itens?.map(i => i.nome),
    ]);
  });

  const exportarCSV = () => {
    const linhas = [
      ['ID', 'Email', 'Estado', 'Total (MZN)', 'Forma de entrega', 'Taxa de entrega (MZN)', 'Morada', 'Cidade', 'Telefone', 'Data'],
      ...filtradas.map(e => [
        e.id,
        e.cliente_email || '',
        e.estado,
        (e.total || 0).toFixed(2),
        e.forma_entrega ? FORMAS_ENTREGA[e.forma_entrega] : '',
        e.entrega_sob_consulta ? 'Sob consulta' : (e.taxa_entrega || 0).toFixed(2),
        e.morada_entrega || '',
        e.cidade_entrega || '',
        e.telefone_contacto || '',
        formatarData(e.criado_em),
      ]),
    ];
    const csv = linhas.map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `encomendas_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', height: '100vh' }}>
      {/* Lista */}
      <div style={{ width: 420, borderRight: '1px solid var(--gray-200)', display: 'flex', flexDirection: 'column', background: 'white' }}>
        <div className="admin-topbar" style={{ position: 'sticky', top: 0 }}>
          <h1>Encomendas</h1>
          <button className="btn btn-outline btn-sm" onClick={exportarCSV} title="Exportar CSV" style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Download size={14} strokeWidth={1.5} /> CSV</button>
        </div>
        <div style={{ padding: '12px 20px 0', borderBottom: '1px solid var(--gray-200)' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            <button
              onClick={() => setFiltroEstado('')}
              className={`filtro-btn${filtroEstado === '' ? ' active' : ''}`}
              style={{ fontSize: 11 }}
            >
              Todas {filtroEstado === '' && <span style={{ opacity: 0.6 }}>({encomendas.length})</span>}
            </button>
            {ESTADOS.map(est => {
              const count = encomendas.filter(e => e.estado === est).length;
              return (
                <button
                  key={est}
                  onClick={() => setFiltroEstado(est)}
                  className={`filtro-btn${filtroEstado === est ? ' active' : ''}`}
                  style={{ fontSize: 11 }}
                >
                  {badgeEstadoLabel(est)} {count > 0 && <span style={{ opacity: 0.6 }}>({count})</span>}
                </button>
              );
            })}
          </div>
          <input
            placeholder="Pesquisar por referência, cliente, telefone, produto..."
            value={filtro}
            onChange={e => setFiltro(e.target.value)}
            style={{ width: '100%', padding: '8px 14px', borderRadius: 8, border: '1.5px solid var(--gray-200)', fontSize: 14, fontFamily: 'Inter, sans-serif', outline: 'none', marginBottom: 12 }}
          />
        </div>
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {loading ? <div className="loading"><div className="spinner" /></div> :
            filtradas.map(enc => (
              <div key={enc.id}
                onClick={() => { setSeleccionada(enc); setNotas(enc.notas_admin || ''); }}
                style={{ padding: '16px 20px', borderBottom: '1px solid var(--gray-100)', cursor: 'pointer', background: seleccionada?.id === enc.id ? 'var(--gray-100)' : 'white', transition: 'background 0.15s' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <code style={{ fontSize: 12, fontWeight: 700 }}>{referenciaEncomenda(enc)}</code>
                  <span className={`badge-estado ${badgeEstadoClass(enc.estado as EstadoEncomenda)}`} style={{ fontSize: 11 }}>{badgeEstadoLabel(enc.estado as EstadoEncomenda)}</span>
                </div>
                <p style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 2 }}>{enc.cliente_nome || enc.cliente_email || (enc.cliente_id?.startsWith('wa_') ? enc.cliente_id.replace('wa_', '') : '—')}</p>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>{formatarData(enc.criado_em)}</span>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>{enc.total?.toFixed(2)} MZN</span>
                </div>
              </div>
            ))
          }
        </div>
      </div>

      {/* Detalhe */}
      <div style={{ flex: 1, overflowY: 'auto', background: '#f8f8f6' }}>
        {!seleccionada ? (
          <div className="empty-state" style={{ paddingTop: 120 }}>
            <div className="icon"><Package size={40} strokeWidth={1.5} /></div>
            <h3>Selecciona uma encomenda</h3>
          </div>
        ) : (
          <div style={{ padding: 32, maxWidth: 720 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
              <h2 style={{ fontSize: 18, fontWeight: 700 }}>{referenciaEncomenda(seleccionada)}</h2>
              <span className={`badge-estado ${badgeEstadoClass(seleccionada.estado as EstadoEncomenda)}`} style={{ fontSize: 13 }}>{badgeEstadoLabel(seleccionada.estado as EstadoEncomenda)}</span>
            </div>

            {/* Alterar estado */}
            <div style={{ background: 'white', borderRadius: 12, border: '1px solid var(--gray-200)', padding: 20, marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Alterar estado</h3>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {ESTADOS.map(est => (
                  <button key={est} className={`filtro-btn${seleccionada.estado === est ? ' active' : ''}`} style={{ fontSize: 12 }}
                    onClick={() => handleEstado(seleccionada.id, est)} disabled={salvando}>
                    {badgeEstadoLabel(est)}
                  </button>
                ))}
              </div>
            </div>

            {/* Pagamento */}
            <div style={{ background: 'white', borderRadius: 12, border: '1px solid var(--gray-200)', padding: 20, marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}><CreditCard size={14} strokeWidth={1.5} /> Pagamento</h3>
                {seleccionada.pagamento_metodo && seleccionada.pagamento_metodo !== 'paysuite' && (
                  <button className="btn btn-outline btn-sm" onClick={verificarPagamento} disabled={verificando} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <RefreshCw size={13} strokeWidth={1.5} /> {verificando ? 'A verificar…' : 'Verificar pagamento'}
                  </button>
                )}
              </div>
              <p style={{ fontSize: 14, color: 'var(--gray-600)', marginBottom: 4 }}>
                Método: <strong>{seleccionada.pagamento_metodo ? METODOS_PAGAMENTO[seleccionada.pagamento_metodo] ?? seleccionada.pagamento_metodo : '—'}</strong>
                {' · '}Estado: <strong>{seleccionada.pagamento_estado === 'pago' ? 'Pago' : (seleccionada.pagamento_estado || '—')}</strong>
              </p>
              <p style={{ fontSize: 14, color: 'var(--gray-600)', display: 'flex', alignItems: 'center', gap: 6 }}>
                Referência{seleccionada.pagamento_gateway ? ` ${GATEWAYS_PAGAMENTO[seleccionada.pagamento_gateway] ?? seleccionada.pagamento_gateway}` : ''}:{' '}
                {seleccionada.pagamento_ref ? (
                  <>
                    <code style={{ fontWeight: 700 }}>{seleccionada.pagamento_ref}</code>
                    <button
                      title="Copiar referência"
                      onClick={() => { navigator.clipboard.writeText(seleccionada.pagamento_ref!); mostrarToast('Referência copiada', 'success'); }}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--gray-500)', display: 'flex' }}
                    >
                      <Copy size={13} strokeWidth={1.5} />
                    </button>
                  </>
                ) : <span>—</span>}
              </p>
              {tentativas && tentativas.length > 0 && (
                <div style={{ marginTop: 12, borderTop: '1px solid var(--gray-100)', paddingTop: 8 }}>
                  {tentativas.map(t => (
                    <div key={t.reference} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--gray-600)', padding: '4px 0' }}>
                      <code>{t.reference}</code>
                      <span>{t.metodo ? METODOS_PAGAMENTO[t.metodo] ?? t.metodo : ''} · local: {t.estado_local}{t.estado_gateway ? ` · ${GATEWAYS_PAGAMENTO[t.gateway] ?? t.gateway}: ${t.estado_gateway}` : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Notas admin */}
            <div style={{ background: 'white', borderRadius: 12, border: '1px solid var(--gray-200)', padding: 20, marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Notas para o cliente</h3>
              <textarea value={notas} onChange={e => setNotas(e.target.value)} placeholder="Ex: Produto chega amanhã..." style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: '1.5px solid var(--gray-200)', fontSize: 14, fontFamily: 'Inter, sans-serif', resize: 'vertical', minHeight: 80, outline: 'none' }} />
              <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} onClick={handleNotas} disabled={salvando}>Guardar notas</button>
            </div>

            {/* Itens */}
            <div style={{ background: 'white', borderRadius: 12, border: '1px solid var(--gray-200)', padding: 20, marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Produtos ({seleccionada.itens?.length})</h3>
              {seleccionada.itens?.map(item => (
                <div key={item.key} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 14 }}>
                  <div>
                    <p style={{ fontWeight: 500 }}>{item.nome}</p>
                    <p style={{ fontSize: 12, color: 'var(--gray-400)' }}>{item.tamanho && `Tam: ${item.tamanho}`} {item.cor && `· ${item.cor}`} · Qtd: {item.quantidade}</p>
                    {item.url_origem && (
                      <p style={{ fontSize: 12 }}>
                        <a href={item.url_origem} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gray-500)' }}>Ver produto original ↗</a>
                      </p>
                    )}
                  </div>
                  <p style={{ fontWeight: 700 }}>{(item.preco * item.quantidade).toFixed(2)} MZN</p>
                </div>
              ))}
              {seleccionada.forma_entrega && (
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 12, fontSize: 14, color: 'var(--gray-600)' }}>
                  <span>{FORMAS_ENTREGA[seleccionada.forma_entrega]}</span>
                  <span>{textoTaxaEntrega(seleccionada)}</span>
                </div>
              )}
              {!!seleccionada.desconto_voucher && (
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 8, fontSize: 14, color: 'var(--gray-600)' }}>
                  <span>Voucher de fidelidade</span><span>−{seleccionada.desconto_voucher.toFixed(2)} MZN</span>
                </div>
              )}
              {!!seleccionada.saldo_usado && (
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 8, fontSize: 14, color: 'var(--gray-600)' }}>
                  <span>Saldo de prenda</span><span>−{seleccionada.saldo_usado.toFixed(2)} MZN</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 12, fontWeight: 700 }}>
                <span>Total{seleccionada.desconto_voucher || seleccionada.saldo_usado ? ' a pagar' : ''}</span><span>{seleccionada.total?.toFixed(2)} MZN</span>
              </div>
            </div>

            {/* Entrega */}
            <div style={{ background: 'white', borderRadius: 12, border: '1px solid var(--gray-200)', padding: 20 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>
                Entrega{seleccionada.forma_entrega ? ` — ${FORMAS_ENTREGA[seleccionada.forma_entrega]}` : ''}
              </h3>
              <p style={{ fontSize: 14, color: 'var(--gray-600)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}><Mail size={14} strokeWidth={1.5} /> {seleccionada.cliente_email}</p>
              {seleccionada.forma_entrega !== 'recolha' && (
                <p style={{ fontSize: 14, color: 'var(--gray-600)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}><MapPin size={14} strokeWidth={1.5} /> {seleccionada.morada_entrega}, {seleccionada.cidade_entrega}</p>
              )}
              <p style={{ fontSize: 14, color: 'var(--gray-600)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}><Phone size={14} strokeWidth={1.5} /> {seleccionada.telefone_contacto}</p>
              {seleccionada.notas && <p style={{ fontSize: 14, color: 'var(--gray-600)', display: 'flex', alignItems: 'center', gap: 6 }}><FileText size={14} strokeWidth={1.5} /> {seleccionada.notas}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
