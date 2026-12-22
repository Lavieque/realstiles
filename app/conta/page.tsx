'use client';
import { Suspense, useState, useEffect } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Image from '@/components/CloudImage';
import Link from 'next/link';
import { login, loginGoogle, registar, recuperarSenha, onAuthChange, getPerfil, logout, actualizarPerfil, temAcessoAdmin, abrePainelAdmin, pedirMudancaEmail, eliminarConta, sincronizarEmailPerfil } from '@/lib/auth';
import { signInWithCustomToken } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { sendEmailVerification } from 'firebase/auth';
import { getEncomendasCliente, badgeEstadoLabel, badgeEstadoClass, formatarData, referenciaEncomenda } from '@/lib/encomendas';
import type { Encomenda, EstadoEncomenda } from '@/lib/encomendas';
import { mostrarToast } from '@/components/Toast';
import type { Perfil } from '@/lib/auth';
import type { User } from 'firebase/auth';
import { AlertTriangle, Package, Heart, Truck, MessageCircle, Settings, Key, LogOut, Check, Mail, Smartphone, ArrowLeft, Pencil, MessageSquareText, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-fetch';
import { caminhoInternoSeguro } from '@/lib/sessao';
import BeneficiosConta from '@/components/BeneficiosConta';

type Tab = 'entrar' | 'registar' | 'recuperar';
type Metodo = 'email' | 'whatsapp';
type OtpStep = 'telefone' | 'codigo';

export default function ContaPage() {
  return (
    <Suspense fallback={<div className="auth-split"><div className="auth-lado-form"><div className="loading"><div className="spinner" /></div></div></div>}>
      <ContaInner />
    </Suspense>
  );
}

function ContaInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab') as Tab | null;
  // Só caminhos internos: o parâmetro vem do URL (ver lib/sessao.ts)
  const redirect = caminhoInternoSeguro(searchParams.get('redirect'));
  const sessaoExpirada = searchParams.get('sessao') === 'expirada';

  const [tab, setTab] = useState<Tab>(tabParam || 'entrar');
  const [metodo, setMetodo] = useState<Metodo>('email');
  const [otpStep, setOtpStep] = useState<OtpStep>('telefone');
  const [whatsappActivo, setWhatsappActivo] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [painelAdmin, setPainelAdmin] = useState(false);
  const [encomendas, setEncomendas] = useState<Encomenda[]>([]);
  const [totalEncomendas, setTotalEncomendas] = useState(0);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ nome: '', email: '', password: '', telefone: '', codigo: '' });
  const [editando, setEditando] = useState(false);
  const [editForm, setEditForm] = useState({ nome: '', telefone: '', morada: '' });
  const [salvandoPerfil, setSalvandoPerfil] = useState(false);
  const [painel, setPainel] = useState<'email' | 'eliminar' | null>(null);
  const [novoEmail, setNovoEmail] = useState('');
  const [passwordConfirma, setPasswordConfirma] = useState('');
  const [aProcessar, setAProcessar] = useState(false);

  useEffect(() => {
    fetch('/api/config/notify').then(r => r.json()).catch(() => ({})).then(notify => {
      const activo = notify.whatsapp_ativo === true && notify.whatsapp_login === true;
      setWhatsappActivo(activo);
      if (!activo) setMetodo('email');
    });
  }, []);

  useEffect(() => {
    const unsub = onAuthChange(async (u) => {
      setUser(u);
      if (u) {
        const [p, enc] = await Promise.all([
          getPerfil(u.uid),
          getEncomendasCliente(u.uid),
        ]);
        // Se o novo email já foi confirmado, o perfil ainda tem o antigo
        if (p && await sincronizarEmailPerfil(u, p).catch(() => false)) p.email = u.email || p.email;
        setPerfil(p);
        abrePainelAdmin(p).then(setPainelAdmin);
        setEncomendas(enc.slice(0, 3));
        setTotalEncomendas(enc.length);
      }
    });
    return unsub;
  }, []);

  const f = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(prev => ({ ...prev, [k]: e.target.value }));

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await login(form.email, form.password);
      router.push(redirect);
    } catch {
      mostrarToast('Email ou password incorrectos', 'error');
    } finally { setLoading(false); }
  };

  const handleGoogle = async () => {
    setLoading(true);
    try {
      await loginGoogle();
      router.push(redirect);
    } catch {
      mostrarToast('Erro ao entrar com Google', 'error');
    } finally { setLoading(false); }
  };

  const handleRegistar = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await registar(form.nome, form.email, form.password, form.telefone);
      mostrarToast('Conta criada! Verifica o teu email para activar a conta.', 'success');
      apiFetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo: 'bem_vindo', nome: form.nome, email: form.email }),
      }).catch(() => {});
      router.push(redirect);
    } catch (err: unknown) {
      const msg = (err as { code?: string }).code === 'auth/email-already-in-use'
        ? 'Este email já está registado'
        : 'Erro ao criar conta';
      mostrarToast(msg, 'error');
    } finally { setLoading(false); }
  };

  const handleRecuperar = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await recuperarSenha(form.email);
      mostrarToast('Email de recuperação enviado!', 'success');
      setTab('entrar');
    } catch {
      mostrarToast('Email não encontrado', 'error');
    } finally { setLoading(false); }
  };

  const handleEnviarOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.telefone) return;
    setLoading(true);
    try {
      const res = await fetch('/api/notify/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telefone: form.telefone.replace(/\D/g, ''), modo: tab === 'entrar' ? 'login' : 'registar' }),
      });
      const data = await res.json();
      if (res.ok) {
        mostrarToast('Código enviado para o teu WhatsApp!', 'success');
        setOtpStep('codigo');
      } else {
        mostrarToast(data.erro || 'Erro ao enviar código', 'error');
      }
    } catch {
      mostrarToast('Erro ao contactar o serviço. Tenta mais tarde.', 'error');
    } finally { setLoading(false); }
  };

  const handleVerificarOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const payload: Record<string, string> = {
        telefone: form.telefone.replace(/\D/g, ''),
        codigo: form.codigo,
      };
      // Registo: passa o nome para criar o perfil no servidor
      if (tab === 'registar') payload.nome = form.nome;
      const res = await fetch('/api/notify/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        mostrarToast(data.erro || 'Código inválido ou expirado', 'error');
        return;
      }
      await signInWithCustomToken(auth, data.token);
      router.push(redirect);
    } catch {
      mostrarToast('Erro ao verificar código', 'error');
    } finally { setLoading(false); }
  };

  const handlePasswordReset = async () => {
    if (!user?.email) return;
    setLoading(true);
    try {
      await recuperarSenha(user.email);
      mostrarToast('Email de recuperação enviado!', 'success');
    } catch {
      mostrarToast('Erro ao enviar email', 'error');
    } finally { setLoading(false); }
  };

  const handleEditarPerfil = () => {
    setEditForm({ nome: perfil?.nome || '', telefone: perfil?.telefone || '', morada: perfil?.morada || '' });
    setEditando(true);
  };

  const handleSalvarPerfil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSalvandoPerfil(true);
    try {
      await actualizarPerfil(user.uid, editForm);
      setPerfil(p => p ? { ...p, ...editForm } : p);
      setEditando(false);
      mostrarToast('Dados actualizados!', 'success');
    } catch {
      mostrarToast('Erro ao guardar. Tenta novamente.', 'error');
    } finally { setSalvandoPerfil(false); }
  };

  const fecharPainel = () => { setPainel(null); setNovoEmail(''); setPasswordConfirma(''); };

  // Contas com password confirmam com ela; as do Google usam o popup
  const precisaPassword = !!user?.providerData.some(p => p.providerId === 'password');

  const mensagemErroAuth = (err: unknown, padrao: string) => {
    switch ((err as { code?: string }).code) {
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
      case 'auth/missing-password': return 'Password incorrecta';
      case 'auth/email-already-in-use': return 'Este email já está registado';
      case 'auth/invalid-email': return 'Email inválido';
      case 'auth/requires-recent-login': return 'Por segurança, sai da conta, entra de novo e repete a operação.';
      case 'auth/popup-closed-by-user': return 'Confirmação cancelada';
      case 'auth/too-many-requests': return 'Demasiadas tentativas. Tenta mais tarde.';
      default: return padrao;
    }
  };

  const handleMudarEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const email = novoEmail.trim();
    if (email.toLowerCase() === (user.email || '').toLowerCase()) {
      mostrarToast('Esse já é o teu email actual', 'error');
      return;
    }
    setAProcessar(true);
    try {
      await pedirMudancaEmail(user, email, passwordConfirma);
      mostrarToast(`Enviámos um link de confirmação para ${email}. O email só muda depois de o confirmares.`, 'success');
      fecharPainel();
    } catch (err) {
      mostrarToast(mensagemErroAuth(err, 'Erro ao alterar o email. Tenta novamente.'), 'error');
    } finally { setAProcessar(false); }
  };

  const handleEliminarConta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setAProcessar(true);
    try {
      await eliminarConta(user, passwordConfirma);
      mostrarToast('A tua conta foi eliminada.', 'success');
      setUser(null); setPerfil(null); setEncomendas([]);
      fecharPainel();
      router.push('/');
    } catch (err) {
      mostrarToast(mensagemErroAuth(err, 'Erro ao eliminar a conta. Tenta novamente.'), 'error');
    } finally { setAProcessar(false); }
  };

  const reenviarVerificacao = async () => {
    if (!user) return;
    setLoading(true);
    try {
      await sendEmailVerification(user);
      mostrarToast('Email de verificação reenviado!', 'success');
    } catch {
      mostrarToast('Erro ao reenviar. Tenta mais tarde.', 'error');
    } finally { setLoading(false); }
  };

  // Página de conta (já autenticado)
  if (user && perfil) {
    return (
      <div className="page-wrapper">
        <div className="container">
          <header className="page-header">
            <span className="eyebrow" style={{ marginBottom: 14 }}>A tua área Real Stiles</span>
            <h1 className="display-titulo">A minha conta.</h1>
          </header>

          {!user.emailVerified && user.email && (
            <div style={{ background: '#fff8e1', border: '1px solid #f39c12', borderRadius: 12, padding: '16px 20px', marginBottom: 24, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
              <div>
                <p style={{ fontWeight: 600, fontSize: 14, color: '#b7770d', marginBottom: 2, display: 'flex', alignItems: 'center', gap: 6 }}><AlertTriangle size={14} strokeWidth={1.5} /> Email não verificado</p>
                <p style={{ fontSize: 13, color: '#8a5c00', margin: 0 }}>Verifica o teu email para activar todas as funcionalidades da conta.</p>
              </div>
              <button className="btn btn-sm" onClick={reenviarVerificacao} disabled={loading} style={{ background: '#f39c12', color: 'white', border: 'none', whiteSpace: 'nowrap' }}>
                Reenviar email
              </button>
            </div>
          )}

          <nav className="conta-atalhos" aria-label="Atalhos da conta">
            <Link href="/encomendas"><Package size={20} strokeWidth={1.5} /><span><strong>As minhas encomendas</strong><small>{totalEncomendas} {totalEncomendas === 1 ? 'encomenda' : 'encomendas'}</small></span></Link>
            <Link href="/favoritos"><Heart size={20} strokeWidth={1.5} /><span><strong>Favoritos</strong><small>Os artigos que guardaste</small></span></Link>
            <Link href="/acompanhar"><Truck size={20} strokeWidth={1.5} /><span><strong>Acompanhar encomenda</strong><small>Com a referência</small></span></Link>
            <Link href="/ajuda"><MessageCircle size={20} strokeWidth={1.5} /><span><strong>Ajuda e contacto</strong><small>Fala com a equipa</small></span></Link>
          </nav>

          <BeneficiosConta />

          <div className="conta-grid">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ background: 'var(--black)', borderRadius: 16, padding: 28, color: 'white', position: 'relative', overflow: 'hidden' }}>
                <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at 80% 20%, rgba(201,164,60,0.18) 0%, transparent 60%)', pointerEvents: 'none' }} />
                <div style={{ position: 'relative', zIndex: 1 }}>
                  <div style={{ width: 60, height: 60, borderRadius: '50%', background: 'rgba(201,164,60,0.2)', border: '2px solid rgba(201,164,60,0.4)', color: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 24, fontFamily: 'Playfair Display, serif', marginBottom: 16 }}>
                    {(perfil.nome || 'U')[0].toUpperCase()}
                  </div>
                  <p style={{ fontWeight: 700, fontSize: 18, marginBottom: 4 }}>{perfil.nome}</p>
                  <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>{perfil.email || perfil.telefone}</p>
                  {perfil.admin && <span style={{ display: 'inline-block', marginTop: 10, background: 'rgba(201,164,60,0.2)', color: 'var(--accent)', fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 100, border: '1px solid rgba(201,164,60,0.3)', letterSpacing: '0.06em' }}>ADMIN</span>}
                </div>
              </div>

              <div style={{ background: 'white', borderRadius: 16, border: '1px solid var(--gray-200)', padding: 24 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                  <p style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--gray-400)', margin: 0 }}>Dados de contacto</p>
                  {!editando && (
                    <button onClick={handleEditarPerfil} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--gray-500)', display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '2px 6px', borderRadius: 6 }}>
                      <Pencil size={12} strokeWidth={1.5} /> Editar
                    </button>
                  )}
                </div>
                {editando ? (
                  <form onSubmit={handleSalvarPerfil} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: 11 }}>Nome</label>
                      <input value={editForm.nome} onChange={e => setEditForm(f => ({ ...f, nome: e.target.value }))} placeholder="O teu nome" required />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: 11 }}>Telefone</label>
                      <input value={editForm.telefone} onChange={e => setEditForm(f => ({ ...f, telefone: e.target.value }))} placeholder="+258 8X XXX XXXX" />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: 11 }}>Morada</label>
                      <input value={editForm.morada} onChange={e => setEditForm(f => ({ ...f, morada: e.target.value }))} placeholder="Rua, bairro, cidade" />
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                      <button className="btn btn-primary btn-sm" type="submit" disabled={salvandoPerfil} style={{ flex: 1 }}>{salvandoPerfil ? 'A guardar...' : 'Guardar'}</button>
                      <button className="btn btn-outline btn-sm" type="button" onClick={() => setEditando(false)} style={{ flex: 1 }}>Cancelar</button>
                    </div>
                  </form>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {user.email && (
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <p style={{ fontSize: 11, color: 'var(--gray-400)', marginBottom: 2 }}>Email</p>
                          {painel !== 'email' && (
                            <button onClick={() => { fecharPainel(); setPainel('email'); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--gray-500)', fontSize: 12, padding: '2px 6px' }}>Alterar</button>
                          )}
                        </div>
                        <p style={{ fontSize: 14, fontWeight: 500, wordBreak: 'break-all' }}>{user.email}</p>
                        {painel === 'email' && (
                          <form onSubmit={handleMudarEmail} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                            <div className="form-group" style={{ marginBottom: 0 }}>
                              <label style={{ fontSize: 11 }}>Novo email</label>
                              <input type="email" required value={novoEmail} onChange={e => setNovoEmail(e.target.value)} placeholder="novo@email.com" autoFocus />
                            </div>
                            {precisaPassword && (
                              <div className="form-group" style={{ marginBottom: 0 }}>
                                <label style={{ fontSize: 11 }}>Password actual</label>
                                <input type="password" required value={passwordConfirma} onChange={e => setPasswordConfirma(e.target.value)} placeholder="••••••••" />
                              </div>
                            )}
                            <p style={{ fontSize: 12, color: 'var(--gray-500)', margin: 0 }}>Enviamos um link de confirmação para o novo email. O email da conta só muda depois de o confirmares.</p>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button className="btn btn-primary btn-sm" type="submit" disabled={aProcessar} style={{ flex: 1 }}>{aProcessar ? 'A enviar...' : 'Enviar confirmação'}</button>
                              <button className="btn btn-outline btn-sm" type="button" onClick={fecharPainel} style={{ flex: 1 }}>Cancelar</button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                    <div style={user.email ? { borderTop: '1px solid var(--gray-100)', paddingTop: 14 } : undefined}>
                      <p style={{ fontSize: 11, color: 'var(--gray-400)', marginBottom: 2 }}>Telefone</p>
                      <p style={{ fontSize: 14, fontWeight: 500 }}>{perfil.telefone || '—'}</p>
                    </div>
                    <div style={{ borderTop: '1px solid var(--gray-100)', paddingTop: 14 }}>
                      <p style={{ fontSize: 11, color: 'var(--gray-400)', marginBottom: 2 }}>Morada</p>
                      <p style={{ fontSize: 14, fontWeight: 500 }}>{perfil.morada || '—'}</p>
                    </div>
                  </div>
                )}
              </div>

              <div style={{ background: 'white', borderRadius: 16, border: '1px solid var(--gray-200)', padding: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <a href="/encomendas" className="btn btn-outline btn-full" style={{ justifyContent: 'flex-start', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8 }}><Package size={16} strokeWidth={1.5} /> Todas as encomendas</a>
                <a href="/reclamacoes" className="btn btn-outline btn-full" style={{ justifyContent: 'flex-start', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8 }}><MessageSquareText size={16} strokeWidth={1.5} /> As minhas reclamações</a>
                {painelAdmin && <a href="/admin" className="btn btn-outline btn-full" style={{ justifyContent: 'flex-start', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8 }}><Settings size={16} strokeWidth={1.5} /> Painel admin</a>}
                {user.email && <button className="btn btn-outline btn-full" style={{ justifyContent: 'flex-start', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8 }} onClick={handlePasswordReset} disabled={loading}><Key size={16} strokeWidth={1.5} /> Alterar password</button>}
                <button className="btn btn-outline btn-full" style={{ justifyContent: 'flex-start', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8, color: 'var(--red)', borderColor: 'var(--red)' }} onClick={async () => { await logout(); setUser(null); setPerfil(null); setEncomendas([]); }}><LogOut size={16} strokeWidth={1.5} /> Sair da conta</button>
                {!temAcessoAdmin(perfil) && (
                  painel === 'eliminar' ? (
                    <form onSubmit={handleEliminarConta} style={{ display: 'flex', flexDirection: 'column', gap: 10, border: '1px solid var(--red)', borderRadius: 12, padding: 14, marginTop: 4 }}>
                      <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--red)', margin: 0 }}>Eliminar a conta definitivamente?</p>
                      <p style={{ fontSize: 12, color: 'var(--gray-600)', margin: 0 }}>Perdes o acesso e os dados do perfil. Esta acção não pode ser desfeita.</p>
                      {precisaPassword && (
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label style={{ fontSize: 11 }}>Password actual</label>
                          <input type="password" required value={passwordConfirma} onChange={e => setPasswordConfirma(e.target.value)} placeholder="••••••••" autoFocus />
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button className="btn btn-sm" type="submit" disabled={aProcessar} style={{ flex: 1, background: 'var(--red)', color: 'white', border: 'none' }}>{aProcessar ? 'A eliminar...' : 'Eliminar conta'}</button>
                        <button className="btn btn-outline btn-sm" type="button" onClick={fecharPainel} disabled={aProcessar} style={{ flex: 1 }}>Cancelar</button>
                      </div>
                    </form>
                  ) : (
                    <button className="btn btn-outline btn-full" style={{ justifyContent: 'flex-start', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8, color: 'var(--gray-500)' }} onClick={() => { fecharPainel(); setPainel('eliminar'); }}><Trash2 size={16} strokeWidth={1.5} /> Eliminar conta</button>
                  )
                )}
              </div>
            </div>

            <div style={{ background: 'white', borderRadius: 16, border: '1px solid var(--gray-200)', padding: 28 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <h2 style={{ fontSize: 16, fontWeight: 700 }}>Encomendas recentes</h2>
                <a href="/encomendas" className="btn btn-outline btn-sm">Ver todas →</a>
              </div>
              {encomendas.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--gray-400)' }}>
                  <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center' }}><Package size={48} strokeWidth={1.5} /></div>
                  <p style={{ fontSize: 14, marginBottom: 16 }}>Ainda não fizeste nenhuma encomenda.</p>
                  <a href="/" className="btn btn-primary btn-sm">Ver produtos</a>
                </div>
              ) : (
                <>
                  {encomendas.map(enc => (
                    <a key={enc.id} href={`/encomenda/${enc.id}`} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '16px 0', borderBottom: '1px solid var(--gray-100)', textDecoration: 'none', color: 'inherit' }}>
                      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                        {enc.itens?.slice(0, 2).map((item, i) => (
                          <Image key={i} src={item.imagem || '/placeholder.svg'} alt={item.nome} width={44} height={56} style={{ objectFit: 'cover', borderRadius: 8, flexShrink: 0 }} />
                        ))}
                        {(enc.itens?.length || 0) > 2 && (
                          <div style={{ width: 44, height: 56, borderRadius: 8, background: 'var(--gray-100)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 600, color: 'var(--gray-400)', flexShrink: 0 }}>+{enc.itens!.length - 2}</div>
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                          <code style={{ fontSize: 11, background: 'var(--gray-100)', padding: '2px 7px', borderRadius: 5, fontWeight: 600 }}>{referenciaEncomenda(enc)}</code>
                          <span style={{ fontSize: 11, color: 'var(--gray-400)' }}>{formatarData(enc.criado_em)}</span>
                        </div>
                        <p style={{ fontSize: 13, color: 'var(--gray-600)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {enc.itens?.map(i => i.nome).join(', ')}
                        </p>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <span className={`badge-estado ${badgeEstadoClass(enc.estado as EstadoEncomenda)}`} style={{ fontSize: 11, display: 'block', marginBottom: 6 }}>{badgeEstadoLabel(enc.estado as EstadoEncomenda)}</span>
                        <strong style={{ fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{enc.total?.toFixed(2)} MZN</strong>
                      </div>
                    </a>
                  ))}
                  <a href="/encomendas" style={{ display: 'block', textAlign: 'center', marginTop: 20, fontSize: 13, color: 'var(--gray-400)', textDecoration: 'none' }}>
                    Ver histórico completo →
                  </a>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-split">
      <div className="auth-lado-marca">
        <div className="auth-marca-conteudo">
          <Link href="/">
            <Image src="/img/logo.png" alt="Real Stiles" width={48} height={48} style={{ height: 48, width: 48 }} />
          </Link>
          <h2 className="auth-marca-titulo">Tudo o que precisas.<br /><em>Num só lugar.</em></h2>
          <p className="auth-marca-sub">Moda, eletrónica, beleza e casa. Escolhes tu, tratamos nós.</p>
          <div className="auth-marca-pontos">
            <div className="auth-ponto"><span><Check size={14} strokeWidth={1.5} /></span> Entrega em todo o país</div>
            <div className="auth-ponto"><span><Check size={14} strokeWidth={1.5} /></span> Pagamento seguro</div>
            <div className="auth-ponto"><span><Check size={14} strokeWidth={1.5} /></span> Apoio em cada etapa</div>
          </div>
          {/* WhatsApp info — só aparece quando o serviço está activo */}
          {whatsappActivo && (
            <div className="auth-wa-info">
              <div className="auth-wa-icon">
                <svg width="20" height="20" viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="24" fill="#25D366"/><path d="M34.5 13.4C32.1 11 28.9 9.5 25.5 9.5C18.3 9.5 12.5 15.3 12.5 22.5C12.5 24.9 13.1 27.2 14.3 29.2L12.3 36.5L19.8 34.5C21.7 35.6 23.6 36.2 25.5 36.2C32.7 36.2 38.5 30.4 38.5 23.2C38.5 19.8 37.1 16.6 34.5 13.4ZM25.5 33.9C23.8 33.9 22.1 33.4 20.6 32.5L20.2 32.3L15.8 33.5L17 29.2L16.8 28.8C15.8 27.2 15.2 25.4 15.2 23.5C15.2 17.9 19.9 13.2 25.5 13.2C28.2 13.2 30.7 14.3 32.6 16.2C34.5 18.1 35.6 20.6 35.6 23.3C35.8 28.9 31.1 33.9 25.5 33.9Z" fill="white"/></svg>
              </div>
              <div>
                <p className="auth-wa-titulo">Entra com WhatsApp</p>
                <p className="auth-wa-desc">Sem password. Recebe um código no teu WhatsApp e entra em segundos.</p>
              </div>
            </div>
          )}
        </div>
        <Link href="/" className="auth-volta-loja" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ArrowLeft size={14} strokeWidth={1.5} /> Voltar à loja</Link>
        <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.7)', margin: '8px 0 0' }}>Também podes comprar como visitante. <Link href="/loja" style={{ color: 'white', fontWeight: 600 }}>Continuar sem conta</Link></p>
      </div>

      <div className="auth-lado-form">
        <div className="auth-form-wrap">

          {sessaoExpirada && (
            <div role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px', marginBottom: 20, borderRadius: 10, background: '#fff8e6', border: '1px solid #f7d58a', color: '#7a5200', fontSize: 13, lineHeight: 1.5 }}>
              <AlertTriangle size={16} strokeWidth={1.8} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>A tua sessão terminou. Entra de novo para voltares à página onde estavas.</span>
            </div>
          )}

          {tab !== 'recuperar' && (
            <>
              <h1 className="auth-form-titulo">
                {tab === 'entrar' ? 'Bem-vindo de volta' : 'Criar conta'}
              </h1>
              <p className="auth-form-sub">
                {tab === 'entrar' ? 'Entra na tua conta para continuar.' : 'Regista-te para começar a comprar.'}
              </p>
              <div className="auth-tabs">
                {(['entrar', 'registar'] as Tab[]).map(t => (
                  <button key={t} onClick={() => { setTab(t); setMetodo('email'); setOtpStep('telefone'); }} className={`auth-tab${tab === t ? ' active' : ''}`}>
                    {t === 'entrar' ? 'Entrar' : 'Registar'}
                  </button>
                ))}
              </div>

              {/* Selector de método */}
              {whatsappActivo && (
                <div className="auth-metodo-tabs">
                  <button
                    type="button"
                    data-metodo="email"
                    className={`auth-metodo-tab${metodo === 'email' ? ' active' : ''}`}
                    onClick={() => setMetodo('email')}
                  >
                    <Mail size={14} strokeWidth={1.5} /> Email
                  </button>
                  <button
                    type="button"
                    data-metodo="whatsapp"
                    className={`auth-metodo-tab${metodo === 'whatsapp' ? ' active' : ''}`}
                    onClick={() => { setMetodo('whatsapp'); setOtpStep('telefone'); }}
                  >
                    <Smartphone size={14} strokeWidth={1.5} /> WhatsApp
                  </button>
                </div>
              )}
            </>
          )}

          {tab === 'recuperar' && (
            <>
              <h1 className="auth-form-titulo">Recuperar password</h1>
              <p className="auth-form-sub">Introduz o teu email e enviamos um link de recuperação.</p>
            </>
          )}

          {/* LOGIN EMAIL */}
          {tab === 'entrar' && metodo === 'email' && (
            <form onSubmit={handleLogin} className="auth-form">
              <div className="form-group"><label>Email</label><input type="email" required value={form.email} onChange={f('email')} placeholder="o-teu@email.com" /></div>
              <div className="form-group"><label>Password</label><input type="password" required value={form.password} onChange={f('password')} placeholder="••••••••" /></div>
              <button className="btn btn-primary btn-full" type="submit" disabled={loading}>{loading ? 'A entrar...' : 'Entrar'}</button>
              <p style={{ textAlign: 'center', marginTop: 12, fontSize: 13, color: 'var(--gray-600)' }}>
                <button type="button" onClick={() => setTab('recuperar')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--black)', fontWeight: 600, fontSize: 13 }}>Esqueci a password</button>
              </p>
              <div className="auth-divider"><span>ou</span></div>
              <button type="button" className="btn btn-outline btn-full" onClick={handleGoogle} disabled={loading} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
                Continuar com Google
              </button>
            </form>
          )}

          {/* LOGIN WHATSAPP */}
          {tab === 'entrar' && metodo === 'whatsapp' && (
            <div className="auth-form">
              {otpStep === 'telefone' ? (
                <form onSubmit={handleEnviarOtp}>
                  <div className="auth-wa-explicacao">
                    <p>Introduz o teu número de telemóvel. Enviaremos um código de 6 dígitos para o teu <strong>WhatsApp</strong>.</p>
                  </div>
                  <div className="form-group">
                    <label>Número de telemóvel</label>
                    <input
                      type="tel"
                      required
                      value={form.telefone}
                      onChange={f('telefone')}
                      placeholder="+258 8X XXX XXXX"
                    />
                  </div>
                  <button className="btn btn-wa btn-full" type="submit" disabled={loading}>
                    {loading ? 'A enviar...' : <><Smartphone size={14} strokeWidth={1.5} /> Enviar código via WhatsApp</>}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerificarOtp}>
                  <div className="auth-wa-explicacao">
                    <p>Código enviado para <strong>{form.telefone}</strong>. Verifica o teu WhatsApp.</p>
                  </div>
                  <div className="form-group">
                    <label>Código de verificação</label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={form.codigo}
                      onChange={f('codigo')}
                      placeholder="000000"
                      style={{ letterSpacing: '0.3em', fontSize: 22, textAlign: 'center' }}
                      autoFocus
                    />
                  </div>
                  <button className="btn btn-wa btn-full" type="submit" disabled={loading}>
                    {loading ? 'A verificar...' : 'Verificar código'}
                  </button>
                  <button type="button" className="btn btn-outline btn-full" style={{ marginTop: 8 }} onClick={() => setOtpStep('telefone')}>
                    <ArrowLeft size={14} strokeWidth={1.5} /> Alterar número
                  </button>
                </form>
              )}
            </div>
          )}

          {/* REGISTAR EMAIL */}
          {tab === 'registar' && metodo === 'email' && (
            <form onSubmit={handleRegistar} className="auth-form">
              <div className="form-group"><label>Nome completo</label><input required value={form.nome} onChange={f('nome')} placeholder="O teu nome" /></div>
              <div className="form-group"><label>Email</label><input type="email" required value={form.email} onChange={f('email')} placeholder="o-teu@email.com" /></div>
              <div className="form-group"><label>Password</label><input type="password" required minLength={6} value={form.password} onChange={f('password')} placeholder="Mínimo 6 caracteres" /></div>
              <div className="form-group">
                <label>Telefone <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}>(opcional — para notificações WhatsApp)</span></label>
                <input value={form.telefone} onChange={f('telefone')} placeholder="+258 8X XXX XXXX" />
              </div>
              <button className="btn btn-primary btn-full" type="submit" disabled={loading}>{loading ? 'A criar conta...' : 'Criar conta'}</button>
              <div className="auth-divider"><span>ou</span></div>
              <button type="button" className="btn btn-outline btn-full" onClick={handleGoogle} disabled={loading} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
                Continuar com Google
              </button>
            </form>
          )}

          {/* REGISTAR WHATSAPP */}
          {tab === 'registar' && metodo === 'whatsapp' && (
            <div className="auth-form">
              {otpStep === 'telefone' ? (
                <form onSubmit={handleEnviarOtp}>
                  <div className="auth-wa-explicacao">
                    <p>Cria a tua conta usando apenas o número de telemóvel. Receberás um código no <strong>WhatsApp</strong> para confirmar.</p>
                  </div>
                  <div className="form-group"><label>Nome completo</label><input required value={form.nome} onChange={f('nome')} placeholder="O teu nome" /></div>
                  <div className="form-group">
                    <label>Número de telemóvel</label>
                    <input type="tel" required value={form.telefone} onChange={f('telefone')} placeholder="+258 8X XXX XXXX" />
                  </div>
                  <button className="btn btn-wa btn-full" type="submit" disabled={loading}>
                    {loading ? 'A enviar...' : <><Smartphone size={14} strokeWidth={1.5} /> Enviar código via WhatsApp</>}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerificarOtp}>
                  <div className="auth-wa-explicacao">
                    <p>Código enviado para <strong>{form.telefone}</strong>. Verifica o teu WhatsApp.</p>
                  </div>
                  <div className="form-group">
                    <label>Código de verificação</label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={form.codigo}
                      onChange={f('codigo')}
                      placeholder="000000"
                      style={{ letterSpacing: '0.3em', fontSize: 22, textAlign: 'center' }}
                      autoFocus
                    />
                  </div>
                  <button className="btn btn-wa btn-full" type="submit" disabled={loading}>
                    {loading ? 'A verificar...' : 'Verificar código'}
                  </button>
                  <button type="button" className="btn btn-outline btn-full" style={{ marginTop: 8 }} onClick={() => setOtpStep('telefone')}>
                    <ArrowLeft size={14} strokeWidth={1.5} /> Alterar número
                  </button>
                </form>
              )}
            </div>
          )}

          {tab === 'recuperar' && (
            <form onSubmit={handleRecuperar} className="auth-form">
              <div className="form-group"><label>Email</label><input type="email" required value={form.email} onChange={f('email')} placeholder="o-teu@email.com" /></div>
              <button className="btn btn-primary btn-full" type="submit" disabled={loading}>{loading ? 'A enviar...' : 'Enviar link de recuperação'}</button>
              <button type="button" className="btn btn-outline btn-full" style={{ marginTop: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }} onClick={() => setTab('entrar')}><ArrowLeft size={14} strokeWidth={1.5} /> Voltar</button>
            </form>
          )}

        </div>
      </div>
    </div>
  );
}
