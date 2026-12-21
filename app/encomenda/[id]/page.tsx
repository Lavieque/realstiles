'use client';
import { useState, useEffect } from 'react';
import Image from '@/components/CloudImage';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { onAuthChange } from '@/lib/auth';
import { getConfig } from '@/lib/config-site';
import type { SiteConfig } from '@/lib/config-site';
import { getEncomenda, cancelarEncomenda, badgeEstadoClass, badgeEstadoLabel, formatarData, referenciaEncomenda, FORMAS_ENTREGA, textoTaxaEntrega } from '@/lib/encomendas';
import { useCarrinho } from '@/store/carrinho';
import { apiFetch } from '@/lib/api-fetch';
import { mostrarToast } from '@/components/Toast';
import type { Encomenda, EstadoEncomenda } from '@/lib/encomendas';
import type { User } from 'firebase/auth';
import { Lock, Frown, CheckCircle2, RotateCcw, MessageCircle, Printer, X, ArrowLeft, Clock, Truck, Package, Loader2, CreditCard } from 'lucide-react';
import { consultarEstadoPagamento, getMetodosDisponiveis, iniciarPagamento } from '@/lib/pagamento-cliente';
import { INFO_METODO, nomeMetodo } from '@/lib/metodos-pagamento';
import type { MetodoPagamento } from '@/lib/metodos-pagamento';
import MetodoPagamentoSeletor from '@/components/MetodoPagamentoSeletor';
import PagamentoMovel from '@/components/PagamentoMovel';


type Metodo = MetodoPagamento;

const WHATSAPP_NUM = '258878753754';

const TIMELINE_ESTADOS = [
  { key: 'pendente',   icon: <Clock size={18} strokeWidth={1.5} />,        label: 'Encomenda recebida',  sub: 'A aguardar confirmação da loja' },
  { key: 'confirmada', icon: <CheckCircle2 size={18} strokeWidth={1.5} />, label: 'Encomenda confirmada', sub: 'A loja confirmou a tua encomenda' },
  { key: 'enviada',    icon: <Truck size={18} strokeWidth={1.5} />,        label: 'Encomenda enviada',    sub: 'A encomenda está a caminho' },
  { key: 'entregue',   icon: <Package size={18} strokeWidth={1.5} />,      label: 'Encomenda entregue',   sub: 'Entregue com sucesso' },
];

export default function EncomendaPage({ params }: { params: { id: string } }) {
  const searchParams = useSearchParams();
  const confirmada = searchParams.get('confirmada') === '1';
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [encomenda, setEncomenda] = useState<Encomenda | null>(null);
  const [loading, setLoading] = useState(true);
  const [siteConfig, setSiteConfig] = useState<SiteConfig | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [confirmarCancel, setConfirmarCancel] = useState(false);
  const [retryMetodo, setRetryMetodo] = useState<Metodo>('mpesa');
  const [metodosDisp, setMetodosDisp] = useState<Metodo[] | null>(null);
  const [retryTelefone, setRetryTelefone] = useState('');
  const [retryLoading, setRetryLoading] = useState(false);
  const [retryStatus, setRetryStatus] = useState<'idle' | 'aguardar'>('idle');
  const { adicionarItem, abrirDrawer } = useCarrinho();

  useEffect(() => {
    const unsub = onAuthChange(async (u) => {
      setUser(u);
      if (!u) { setLoading(false); return; }
      const [primeira, cfg] = await Promise.all([getEncomenda(params.id), getConfig()]);
      let enc = primeira;
      // Pagamento ainda por confirmar (regresso do checkout de cartão, ou
      // webhook perdido): pede ao servidor para consultar o gateway.
      if (enc && enc.estado === 'pendente' && enc.pagamento_estado !== 'pago' && enc.pagamento_ref) {
        const r = await consultarEstadoPagamento(enc.id);
        if (r?.pago) enc = await getEncomenda(params.id);
      }
      setEncomenda(enc);
      setSiteConfig(cfg);
      if (enc?.telefone_contacto) setRetryTelefone(enc.telefone_contacto);
      setLoading(false);
    });
    return unsub;
  }, [params.id]);

  useEffect(() => {
    getMetodosDisponiveis().then(lista => {
      setMetodosDisp(lista);
      setRetryMetodo(m => (lista.includes(m) || !lista.length ? m : lista[0]));
    });
  }, []);

  const handleRetry = async () => {
    if (!encomenda) return;
    setRetryLoading(true);
    try {
      // Telemóvel: o popup abre já e é ele que envia o pedido e espera o PIN
      if (INFO_METODO[retryMetodo].movel) {
        setRetryStatus('aguardar');
        return;
      }

      // Cartão → redirect para o checkout
      const data = await iniciarPagamento({ encomendaId: encomenda.id, metodo: retryMetodo });
      if (data.status === 'redirect' && data.checkout_url) {
        window.location.href = data.checkout_url;
        return;
      }
      if (data.status === 'succeeded') window.location.href = `/encomenda/${encomenda.id}?confirmada=1`;
    } catch (err) {
      mostrarToast(err instanceof Error ? err.message : 'Erro ao processar pagamento.', 'error');
    } finally {
      setRetryLoading(false);
    }
  };

  const handleCancelar = async () => {
    if (!encomenda) return;
    setCancelando(true);
    try {
      await cancelarEncomenda(encomenda.id);
      // Avisa a equipa; os dados do email são lidos no servidor a partir da encomenda
      apiFetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo: 'cancelamento_cliente', encomenda_id: encomenda.id }),
      }).catch(() => {});
      setEncomenda(e => e ? { ...e, estado: 'cancelada' } : e);
      mostrarToast(encomenda.desconto_voucher || encomenda.saldo_usado
        ? 'Encomenda cancelada. O voucher e o saldo voltaram para a tua conta.'
        : 'Encomenda cancelada.', 'success');
    } catch (err) {
      mostrarToast(err instanceof Error ? err.message : 'Erro ao cancelar. Tenta novamente.', 'error');
    } finally {
      setCancelando(false);
      setConfirmarCancel(false);
    }
  };

  const handleRepetir = () => {
    if (!encomenda) return;
    encomenda.itens.forEach(item => {
      adicionarItem(
        { id: item.produto_id, nome: item.nome, preco: item.preco, imagens: [item.imagem] },
        item.tamanho, item.cor, item.quantidade
      );
    });
    mostrarToast(`${encomenda.itens.length} artigo${encomenda.itens.length !== 1 ? 's' : ''} adicionado${encomenda.itens.length !== 1 ? 's' : ''} ao carrinho!`, 'success');
    abrirDrawer();
  };

  const handleImprimir = () => window.print();

  if (user === undefined || loading) {
    return <div className="page-wrapper"><div className="container"><div className="loading"><div className="spinner" /> A carregar...</div></div></div>;
  }

  if (!user) {
    return (
      <div className="page-wrapper"><div className="container">
        <div className="empty-state" style={{ paddingTop: 80 }}>
          <div className="icon"><Lock size={40} strokeWidth={1.5} /></div>
          <h3>Acesso restrito</h3>
          <Link href="/conta" className="btn btn-primary" style={{ marginTop: 20 }}>Entrar</Link>
        </div>
      </div></div>
    );
  }

  if (!encomenda) {
    return (
      <div className="page-wrapper"><div className="container">
        <div className="empty-state" style={{ paddingTop: 80 }}>
          <div className="icon"><Frown size={40} strokeWidth={1.5} /></div>
          <h3>Encomenda não encontrada</h3>
          <Link href="/encomendas" className="btn btn-primary" style={{ marginTop: 20 }}>As minhas encomendas</Link>
        </div>
      </div></div>
    );
  }

  const ordemActual = TIMELINE_ESTADOS.findIndex(e => e.key === encomenda.estado);
  const codCurto = encomenda.id.substring(0, 8).toUpperCase();
  const ref = referenciaEncomenda(encomenda);

  // Data de cada estado a partir do histórico (se existir)
  const dataEstado = (key: string): string => {
    const hist = encomenda.historico_estados?.find(h => h.estado === key);
    if (hist) return formatarData(hist.data);
    if (key === encomenda.estado) return formatarData(encomenda.actualizado_em || encomenda.criado_em);
    return '';
  };

  const whatsappUrl = `https://wa.me/${WHATSAPP_NUM}?text=${encodeURIComponent(
    `Olá, tenho uma dúvida sobre a minha encomenda ${ref}.`
  )}`;

  return (
    <div className="page-wrapper">
      <div className="container enc-detalhe-container">

        {confirmada && (
          <div className="enc-confirmada-banner">
            <CheckCircle2 size={24} strokeWidth={1.5} />
            <div>
              <p style={{ fontWeight: 700 }}>Encomenda confirmada!</p>
              <p style={{ fontSize: 14, opacity: 0.9 }}>
                {encomenda?.notif_canal === 'whatsapp'
                  ? 'Receberás uma confirmação pelo WhatsApp. Entraremos em contacto em breve.'
                  : 'Receberás um email com os detalhes. Entraremos em contacto em breve.'}
              </p>
            </div>
          </div>
        )}

        <header className="page-header" style={{ paddingBottom: 24 }}>
          <Link href="/encomendas" className="enc-back-link" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ArrowLeft size={14} strokeWidth={1.5} /> Voltar às encomendas</Link>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <span className="eyebrow" style={{ marginBottom: 12 }}>A tua encomenda</span>
              <h1 className="display-titulo" style={{ fontSize: '1.9rem' }}>{ref}</h1>
              <p style={{ marginTop: 4 }}>{formatarData(encomenda.criado_em)}</p>
            </div>
            <span className={`badge-estado ${badgeEstadoClass(encomenda.estado as EstadoEncomenda)}`} style={{ fontSize: 14, padding: '6px 14px' }}>
              {badgeEstadoLabel(encomenda.estado as EstadoEncomenda)}
            </span>
          </div>
        </header>

        {/* Acções rápidas */}
        <div className="enc-acoes">
          <button className="btn btn-outline btn-sm" onClick={handleRepetir} title="Adicionar os mesmos artigos ao carrinho" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <RotateCcw size={14} strokeWidth={1.5} /> Repetir encomenda
          </button>
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <MessageCircle size={14} strokeWidth={1.5} /> Contactar via WhatsApp
          </a>
          <button className="btn btn-outline btn-sm enc-print-btn" onClick={handleImprimir} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Printer size={14} strokeWidth={1.5} /> Imprimir / PDF
          </button>
          {encomenda.estado === 'pendente' && (
            <button
              className="btn btn-sm enc-cancel-btn"
              onClick={() => setConfirmarCancel(true)}
              disabled={cancelando}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <X size={14} strokeWidth={1.5} /> Cancelar encomenda
            </button>
          )}
        </div>

        {/* Modal de confirmação de cancelamento */}
        {confirmarCancel && (
          <div className="enc-modal-overlay" onClick={() => setConfirmarCancel(false)}>
            <div className="enc-modal" onClick={e => e.stopPropagation()}>
              <h3>Cancelar encomenda?</h3>
              <p>Esta acção não pode ser desfeita. Tens a certeza que queres cancelar a encomenda <strong>{ref}</strong>?</p>
              <div className="enc-modal-acoes">
                <button className="btn btn-outline" onClick={() => setConfirmarCancel(false)}>Não, manter</button>
                <button className="btn enc-cancel-btn" onClick={handleCancelar} disabled={cancelando}>
                  {cancelando ? 'A cancelar…' : 'Sim, cancelar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Retry pagamento ZumboPay */}
        {encomenda.estado === 'pendente' &&
          encomenda.pagamento_metodo &&
          encomenda.pagamento_estado !== 'pago' && (
          <div className="detalhe-card" style={{ border: '1.5px solid #f7b731', background: '#fffdf0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
              <CreditCard size={18} strokeWidth={1.5} />
              <h3 style={{ margin: 0 }}>Pagamento pendente</h3>
            </div>

            {retryStatus === 'aguardar' ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '16px 0', fontSize: 14, color: 'var(--gray-500)' }}>
                <Loader2 size={16} strokeWidth={1.8} style={{ animation: 'spin 1s linear infinite' }} /> A aguardar confirmação do pagamento…
                <PagamentoMovel
                  encomendaId={encomenda.id}
                  metodo={retryMetodo}
                  telefone={retryTelefone}
                  montante={Number(encomenda.total) || 0}
                  iniciar={() => iniciarPagamento({
                    encomendaId: encomenda.id,
                    metodo: retryMetodo,
                    msisdn: retryTelefone,
                    customerName: user?.displayName || encomenda.cliente_email || 'Cliente',
                  })}
                  onPago={() => { window.location.href = `/encomenda/${encomenda.id}?confirmada=1`; }}
                  onFechar={() => setRetryStatus('idle')}
                />
              </div>
            ) : (
              <>
                <div style={{ marginBottom: 14 }}>
                  <MetodoPagamentoSeletor
                    metodos={metodosDisp ?? (Object.keys(INFO_METODO) as Metodo[])}
                    valor={retryMetodo}
                    onChange={setRetryMetodo}
                    compacto
                  />
                </div>
                {retryMetodo !== 'cartao' && (
                  <div className="form-group" style={{ marginBottom: 14 }}>
                    <label style={{ fontSize: 13, marginBottom: 6, display: 'block' }}>Número {INFO_METODO[retryMetodo].nome}</label>
                    <input
                      value={retryTelefone}
                      onChange={e => setRetryTelefone(e.target.value)}
                      type="tel"
                      placeholder={`Ex: ${INFO_METODO[retryMetodo].sub.slice(0, 2)} 000 0000`}
                      style={{ width: '100%' }}
                    />
                  </div>
                )}
                <button className="btn btn-primary btn-full" onClick={handleRetry} disabled={retryLoading}>
                  {retryLoading
                    ? 'A processar...'
                    : retryMetodo === 'cartao'
                      ? 'Pagar com Cartão →'
                      : `Pagar ${encomenda.total?.toFixed(2)} MZN com ${INFO_METODO[retryMetodo].nome}`}
                </button>
              </>
            )}
          </div>
        )}

        {/* Artigos */}
        <div className="detalhe-card">
          <h3>Artigos encomendados</h3>
          {encomenda.itens?.map(item => (
            <div key={item.key} className="item-row">
              <Image src={item.imagem || '/placeholder.svg'} alt={item.nome} width={56} height={72} className="item-img" />
              <div className="item-info">
                <div className="item-info-nome">{item.nome}</div>
                <div className="item-info-sub">
                  {item.tamanho ? `Tamanho: ${item.tamanho}` : ''}
                  {item.cor ? ` · Cor: ${item.cor}` : ''}
                  {' · '}Qtd: {item.quantidade}
                </div>
              </div>
              <div className="item-preco">{(item.preco * item.quantidade).toFixed(2)} MZN</div>
            </div>
          ))}
          {encomenda.forma_entrega && (
            <div className="total-row" style={{ borderTop: 'none', paddingTop: 0, paddingBottom: 0 }}>
              <span style={{ fontSize: 14, color: 'var(--gray-600)' }}>{FORMAS_ENTREGA[encomenda.forma_entrega]}</span>
              <span style={{ fontSize: 14 }}>{textoTaxaEntrega(encomenda)}</span>
            </div>
          )}
          {!!encomenda.desconto_voucher && (
            <div className="total-row" style={{ borderTop: 'none', paddingTop: 0, paddingBottom: 0 }}>
              <span style={{ fontSize: 14, color: 'var(--gray-600)' }}>Voucher de fidelidade</span>
              <span style={{ fontSize: 14, color: 'var(--green)' }}>−{encomenda.desconto_voucher.toFixed(2)} MZN</span>
            </div>
          )}
          {!!encomenda.saldo_usado && (
            <div className="total-row" style={{ borderTop: 'none', paddingTop: 0, paddingBottom: 0 }}>
              <span style={{ fontSize: 14, color: 'var(--gray-600)' }}>Saldo de prenda</span>
              <span style={{ fontSize: 14, color: 'var(--green)' }}>−{encomenda.saldo_usado.toFixed(2)} MZN</span>
            </div>
          )}
          <div className="total-row">
            <span style={{ fontSize: 15, color: 'var(--gray-600)' }}>{encomenda.desconto_voucher || encomenda.saldo_usado ? 'Total a pagar' : 'Total'}</span>
            <span style={{ fontSize: 22, fontWeight: 700 }}>{encomenda.total?.toFixed(2)} MZN</span>
          </div>
        </div>

        {/* Entrega */}
        <div className="detalhe-card">
          <h3>Informações de entrega</h3>
          <div className="info-grid">
            {encomenda.forma_entrega && (
              <div className="info-item"><label>Forma de entrega</label><span>{FORMAS_ENTREGA[encomenda.forma_entrega]}</span></div>
            )}
            {encomenda.forma_entrega !== 'recolha' && (
              <>
                <div className="info-item"><label>Morada</label><span>{encomenda.morada_entrega || '—'}</span></div>
                <div className="info-item"><label>Cidade</label><span>{encomenda.cidade_entrega || '—'}</span></div>
              </>
            )}
            <div className="info-item"><label>Telefone</label><span>{encomenda.telefone_contacto || '—'}</span></div>
            <div className="info-item"><label>Email</label><span>{encomenda.cliente_email || '—'}</span></div>
          </div>
          {encomenda.notas && (
            <div style={{ marginTop: 16 }}>
              <label style={{ fontSize: 12, color: 'var(--gray-400)', display: 'block', marginBottom: 4 }}>Notas</label>
              <span style={{ fontSize: 14 }}>{encomenda.notas}</span>
            </div>
          )}
        </div>

        {/* Timeline */}
        <div className="detalhe-card">
          <h3>Estado da encomenda</h3>

          {encomenda.estado === 'cancelada' ? (
            <ul className="timeline">
              <li>
                <div className="tl-dot done" style={{ background: 'var(--red)', borderColor: 'var(--red)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={14} strokeWidth={2} color="white" /></div>
                <div className="tl-body">
                  <strong>Encomenda cancelada</strong>
                  <span>{formatarData(encomenda.actualizado_em || encomenda.criado_em)}</span>
                </div>
              </li>
            </ul>
          ) : (
            <ul className="timeline">
              {TIMELINE_ESTADOS.map((e, i) => {
                const data = dataEstado(e.key);
                const concluido = i <= ordemActual;
                const actual = i === ordemActual;
                return (
                  <li key={e.key}>
                    <div className={`tl-dot${concluido ? ' done' : ''}`}>{concluido ? e.icon : ''}</div>
                    <div className="tl-body">
                      <strong style={{ color: concluido ? 'var(--black)' : 'var(--gray-400)' }}>{e.label}</strong>
                      <span>
                        {data
                          ? data
                          : actual
                            ? formatarData(encomenda.actualizado_em || encomenda.criado_em)
                            : concluido ? 'Concluído' : 'Pendente'}
                      </span>
                      {actual && <span className="tl-sub">{e.sub}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {encomenda.notas_admin && (
            <div className="nota-admin">
              <strong>Mensagem da loja</strong>
              {encomenda.notas_admin}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Link href="/encomendas" className="btn btn-outline" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ArrowLeft size={14} strokeWidth={1.5} /> As minhas encomendas</Link>
          <Link href="/" className="btn btn-primary">Continuar a comprar</Link>
        </div>
      </div>

      {/* Layout só visível na impressão — modelo Factura-Recibo */}
      {siteConfig && (() => {
        const IVA_TAXA = 0.16;
        const pago = encomenda.pagamento_estado === 'pago';
        const criadoEmDate = (encomenda.criado_em as { toDate?: () => Date } | undefined)?.toDate?.() ?? new Date();
        const anoDoc = criadoEmDate.getFullYear();
        const numeroDoc = `FR ${anoDoc}/${codCurto}`;
        // O saldo de prenda é uma forma de pagamento (entra no total facturado);
        // o voucher é um desconto (já sai do total)
        const totalComIva = (encomenda.total || 0) + (encomenda.saldo_usado || 0);
        const baseTributavel = totalComIva / (1 + IVA_TAXA);
        const valorIva = totalComIva - baseTributavel;
        const metodoLabel = nomeMetodo(encomenda.pagamento_metodo);

        return (
          <div className="fatura-print">
            <div className="fp-header">
              <table className="fp-meta-topo">
                <thead>
                  <tr><th>N.º DO DOCUMENTO</th><th>DATA</th><th>ESTADO</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{numeroDoc}</td>
                    <td>{formatarData(encomenda.criado_em)}</td>
                    <td>{pago ? 'PAGO' : 'Pendente de pagamento'}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="fp-partes">
              <div className="fp-parte">
                <span className="fp-parte-label">FORNECEDOR</span>
                <strong>{siteConfig.empresa_nome}</strong>
                {siteConfig.empresa_nif && <span>NUIT: {siteConfig.empresa_nif}</span>}
                {(siteConfig.empresa_cidade || siteConfig.empresa_morada) && (
                  <span>{[siteConfig.empresa_morada, siteConfig.empresa_cidade].filter(Boolean).join(', ')}</span>
                )}
                {(siteConfig.tel1 || siteConfig.tel2) && (
                  <span>Tel.: {[siteConfig.tel1, siteConfig.tel2].filter(Boolean).join(' / ')}</span>
                )}
              </div>
              <div className="fp-parte">
                <span className="fp-parte-label">CLIENTE</span>
                <strong>{encomenda.cliente_nome || encomenda.cliente_email}</strong>
                <span>NUIT: Consumidor final</span>
                {encomenda.forma_entrega === 'recolha'
                  ? <span>{FORMAS_ENTREGA.recolha}</span>
                  : <span>{encomenda.morada_entrega}{encomenda.cidade_entrega ? `, ${encomenda.cidade_entrega}` : ''}</span>}
                {encomenda.telefone_contacto && <span>Tel.: {encomenda.telefone_contacto}</span>}
              </div>
            </div>

            <table className="fp-tabela">
              <thead>
                <tr>
                  <th className="fp-th-qty">QTD.</th>
                  <th>DESCRIÇÃO</th>
                  <th className="fp-th-num">P. UNIT.</th>
                  <th className="fp-th-num">IVA</th>
                  <th className="fp-th-num">TOTAL</th>
                </tr>
              </thead>
              <tbody>
                {encomenda.itens?.map((item, i) => (
                  <tr key={i}>
                    <td className="fp-td-center">{item.quantidade}</td>
                    <td>
                      {item.nome}
                      {(item.tamanho || item.cor) && (
                        <span className="fp-variante"> — {[item.tamanho && `Tam: ${item.tamanho}`, item.cor && `Cor: ${item.cor}`].filter(Boolean).join(' · ')}</span>
                      )}
                    </td>
                    <td className="fp-td-right">{(Number(item.preco) / (1 + IVA_TAXA)).toFixed(2)} MZN</td>
                    <td className="fp-td-right">{(IVA_TAXA * 100).toFixed(0)}%</td>
                    <td className="fp-td-right">{(Number(item.preco) * item.quantidade).toFixed(2)} MZN</td>
                  </tr>
                ))}
                {!!encomenda.taxa_entrega && (
                  <tr>
                    <td className="fp-td-center">1</td>
                    <td>{FORMAS_ENTREGA.domicilio}</td>
                    <td className="fp-td-right">{(encomenda.taxa_entrega / (1 + IVA_TAXA)).toFixed(2)} MZN</td>
                    <td className="fp-td-right">{(IVA_TAXA * 100).toFixed(0)}%</td>
                    <td className="fp-td-right">{encomenda.taxa_entrega.toFixed(2)} MZN</td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="fp-totais">
              {!!encomenda.desconto_voucher && (
                <div><span>Desconto (voucher de fidelidade)</span><span>−{encomenda.desconto_voucher.toFixed(2)} MZN</span></div>
              )}
              <div><span>Base tributável</span><span>{baseTributavel.toFixed(2)} MZN</span></div>
              <div><span>IVA ({(IVA_TAXA * 100).toFixed(0)}%)</span><span>{valorIva.toFixed(2)} MZN</span></div>
              <div className="fp-total-final"><span>TOTAL</span><span>{totalComIva.toFixed(2)} MZN</span></div>
            </div>

            <div className="fp-rodape">
              <div>
                <strong>Pagamento {pago ? 'recebido integralmente' : 'pendente'}:</strong> {totalComIva.toFixed(2)} MZN — {metodoLabel}
                {encomenda.pagamento_ref && <> — Referência: {encomenda.pagamento_ref}</>}
                {!!encomenda.saldo_usado && encomenda.pagamento_metodo !== 'saldo' && <> (dos quais {encomenda.saldo_usado.toFixed(2)} MZN com saldo de prenda)</>}
              </div>
              {siteConfig.fatura_condicoes && (
                <div><strong>CONDIÇÕES DE ENTREGA:</strong> {siteConfig.fatura_condicoes}</div>
              )}
              {(encomenda.notas || siteConfig.fatura_obs) && (
                <div className="fp-obs">
                  <strong>OBSERVAÇÕES:</strong>
                  {encomenda.notas && <div>{encomenda.notas}</div>}
                  {siteConfig.fatura_obs && <div>{siteConfig.fatura_obs}</div>}
                </div>
              )}
              <p className="fp-nota-legal">
                A utilização de um documento único de factura/recibo deve respeitar o enquadramento fiscal e as regras aplicáveis à emissão e numeração dos documentos.
              </p>
            </div>
          </div>
        );
      })()}

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
