import { useEffect, useState } from 'react';
import { Pagina, Mensagem, VoltarLista } from '../componentes/Pagina';
import { Carregando } from '../componentes/Carregando';
import { Campo, FormDialogo } from '../componentes/Pecas';
import { rpc, textoErro, useDados } from '../lib/api';
import { enderecoDoSite, supabase } from '../lib/supabase';
import { type Perfil } from '../lib/sessao';
import { useSearchParams } from 'react-router-dom';
import { FilaEnvios } from './Envios';

async function chamar(corpo: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('gerenciar-acesso', { body: { ...corpo, destino: enderecoDoSite } });
  if (error) {
    const r = (error as { context?: Response }).context;
    const j = r ? await r.json().catch(() => null) : null;
    throw new Error(j?.erro ?? 'Não foi possível concluir.');
  }
  return data as { link?: string };
}

const abas = [['usuarios', 'Usuários'], ['regras', 'Regras'], ['emails', 'E-mails'], ['envios', 'Envios']] as const;
type Aba = (typeof abas)[number][0];
const apoios: Record<Aba, string> = {
  usuarios: 'Quem entra no portal e com qual perfil. Ninguém se cadastra sozinho.',
  regras: 'Prazos e critérios do portal. A mudança vale daqui para frente e fica registrada no histórico.',
  emails: 'Os textos que o n8n envia. Os dados entram sozinhos nos campos entre chaves.',
  envios: 'Fila de e-mails do portal. Enquanto o n8n não estiver ligado, tudo fica como pendente.',
};

export function Acessos() {
  const [params] = useSearchParams();
  const [aba, setAba] = useState<Aba>(() => (abas.some(([a]) => a === params.get('aba')) ? (params.get('aba') as Aba) : 'usuarios'));
  const [novo, setNovo] = useState(false);
  return (
    <Pagina titulo="Acessos" apoio={apoios[aba]} acoes={aba === 'usuarios' ? <button className="botao" type="button" onClick={() => setNovo(true)}>Novo acesso</button> : undefined}>
      <div className="chips chips-filtro" role="group" aria-label="Acessos">
        {abas.map(([a, nome]) => <button key={a} type="button" className="chip" aria-pressed={aba === a} onClick={() => setAba(a)}>{nome}</button>)}
      </div>
      {aba === 'usuarios' && <Usuarios novo={novo} aoFecharNovo={() => setNovo(false)} />}
      {aba === 'regras' && <Regras />}
      {aba === 'emails' && <ModelosEmail />}
      {aba === 'envios' && <FilaEnvios />}
    </Pagina>
  );
}

type EnvioAcesso = { email: string; situacao: string; quando: string };
const textoEnvio = (e?: EnvioAcesso) => !e ? 'Nunca enviado' : e.situacao === 'enviada' ? `Enviado em ${new Date(e.quando).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : e.situacao === 'pendente' ? 'Na fila do n8n' : e.situacao === 'erro' ? 'Erro no envio, tenta de novo' : 'Não enviado';

function Usuarios({ novo, aoFecharNovo }: { novo: boolean; aoFecharNovo: () => void }) {
  const l = useDados(async () => (await supabase.from('usuarios').select('id, nome, email, perfil, ativo, colaborador_id, tambem_instrutor').order('nome')).data ?? []);
  const cols = useDados(async () => (await supabase.from('colaboradores').select('id, nome, email, ativo').order('nome')).data ?? []);
  const envios = useDados(() => rpc<EnvioAcesso[]>('emails_acesso_enviados'), []);
  const [editar, setEditar] = useState<Acesso | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ativos = (l.dados ?? []).filter((u) => u.ativo);
  const envioDe = (email: string) => envios.dados?.find((e) => e.email === email.toLowerCase());
  async function enviar(ids: string[]) {
    setErro(null); setMsg(null); setEnviando(true);
    try {
      const n = await rpc<number>('enviar_email_acesso', { p_usuarios: ids });
      setMsg(n ? `${n} e-mail(s) de acesso na fila. O n8n envia até 20 por rodada, a cada 10 minutos.` : 'Nenhum e-mail novo: quem foi escolhido já tem um e-mail de acesso aguardando envio.');
      setMarcados([]); void envios.recarregar();
    } catch (e) { setErro(textoErro(e)); } finally { setEnviando(false); }
  }
  const todos = ativos.length > 0 && ativos.every((u) => marcados.includes(u.id));
  return (
    <>
      {erro && <Mensagem tipo="erro" aoFechar={() => setErro(null)}>{erro}</Mensagem>}
      {msg && <Mensagem tipo="ok" aoFechar={() => setMsg(null)}>{msg}</Mensagem>}
      <div className="linha-acoes acoes-lote">
        <button className="botao botao-pequeno" type="button" disabled={!marcados.length || enviando} onClick={() => void enviar(marcados)}>{enviando ? 'Enviando' : `Enviar e-mail de acesso${marcados.length ? ` (${marcados.length})` : ''}`}</button>
        <span className="apoio">Marque as pessoas e envie em lote. O e-mail explica o perfil e como criar a senha.</span>
      </div>
      {l.carregando && !l.dados && <Carregando />}
      <div className="tabela-rolagem"><table className="tabela"><thead><tr><th className="celula-marcar"><label className="opcao"><input type="checkbox" aria-label="Marcar todos os ativos" checked={todos} onChange={(e) => setMarcados(e.target.checked ? ativos.map((u) => u.id) : [])} /></label></th><th>Pessoa</th><th>Perfil</th><th>Colaborador</th><th>Situação</th><th /></tr></thead>
        <tbody>{(l.dados ?? []).map((u) => (
          <tr key={u.id} className={u.ativo ? undefined : 'linha-inativa'}>
            <td className="celula-marcar">{u.ativo && <label className="opcao"><input type="checkbox" aria-label={`Marcar ${u.nome}`} checked={marcados.includes(u.id)} onChange={(e) => setMarcados(e.target.checked ? [...marcados, u.id] : marcados.filter((x) => x !== u.id))} /></label>}</td>
            <td className="celula-principal"><span className="celula-nome">{u.nome}</span><span className="celula-apoio">{u.email}</span></td>
            <td data-rotulo="Perfil">{textoPerfil(u.perfil as Perfil, u.tambem_instrutor)}</td>
            <td data-rotulo="Colaborador">{cols.dados?.find((c) => c.id === u.colaborador_id)?.nome ?? 'Sem vínculo'}</td>
            <td data-rotulo="Situação"><span className="celula-nome">{u.ativo ? 'Ativo' : 'Inativo'}</span><span className="celula-apoio">E-mail de acesso: {textoEnvio(envioDe(u.email)).toLowerCase()}</span></td>
            <td><div className="linha-acoes acoes-acesso">
              <button className="botao botao-discreto botao-pequeno" type="button" onClick={() => setEditar(u as Acesso)}>Editar</button>
              {u.ativo && <button className="botao botao-discreto botao-pequeno" type="button" disabled={enviando} onClick={() => void enviar([u.id])}>Enviar acesso</button>}
              <button className="botao botao-discreto botao-pequeno" type="button" onClick={() => void chamar({ acao: 'ativar', usuario_id: u.id, ativo: !u.ativo }).then(() => l.recarregar()).catch((e) => setErro(textoErro(e)))}>{u.ativo ? 'Desativar' : 'Reativar'}</button>
            </div></td></tr>
        ))}</tbody></table></div>
      {editar && <EditarAcesso u={editar} pessoas={(l.dados ?? []) as PessoaAcesso[]} colaboradores={cols.dados ?? []} aoFechar={() => setEditar(null)} aoSalvar={() => void l.recarregar()} />}
      {novo && <NovoAcesso pessoas={(l.dados ?? []) as PessoaAcesso[]} aoFechar={aoFecharNovo} aoCriar={(texto) => { setMsg(texto); void l.recarregar(); void envios.recarregar(); }} />}
    </>
  );
}

type Acesso = { id: string; nome: string; email: string; perfil: Perfil; ativo: boolean; colaborador_id: string | null; tambem_instrutor: boolean };
// Opções do campo Perfil. Gestor é sempre também instrutor; Gente e Gestão pode ser ou não.
type OpcaoAcesso = 'admin' | 'admin_instrutor' | 'colaborador' | 'instrutor' | 'gestor';
const opcoesAcesso: [OpcaoAcesso, string][] = [['admin', 'Gente e Gestão'], ['admin_instrutor', 'Gente e Gestão / Instrutor'], ['colaborador', 'Colaborador'], ['instrutor', 'Instrutor'], ['gestor', 'Gestor / Instrutor']];
const opcaoDe = (p: Perfil, instrutor: boolean | null | undefined): OpcaoAcesso => (p === 'admin' ? (instrutor === false ? 'admin' : 'admin_instrutor') : p);
const perfilDa = (o: OpcaoAcesso): Perfil => (o === 'admin_instrutor' ? 'admin' : o);
const textoPerfil = (p: Perfil, instrutor?: boolean | null) => opcoesAcesso.find(([k]) => k === opcaoDe(p, instrutor))![1];
const SelecaoPerfil = ({ valor, aoMudar }: { valor: OpcaoAcesso; aoMudar: (o: OpcaoAcesso) => void }) => (
  <Campo rotulo="Perfil"><select value={valor} onChange={(e) => aoMudar(e.target.value as OpcaoAcesso)}>{opcoesAcesso.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
);

const ajudaCadastro = 'Liga o acesso ao cadastro da própria pessoa, para o calendário e o perfil dela. A equipe do gestor é escolhida mais abaixo.';

// Pessoas escolhidas uma a uma. Com alguém escolhido, os departamentos deixam de valer para a equipe.
function EscolherEquipe({ marcados, aoMudar }: { marcados: string[]; aoMudar: (ids: string[]) => void }) {
  const cols = useDados(async () => (await supabase.from('colaboradores').select('id, nome, ativo, departamento_id').order('nome')).data ?? []);
  const deps = useDados(async () => (await supabase.from('departamentos').select('id, nome')).data ?? []);
  const [busca, setBusca] = useState('');
  const termo = busca.trim().toLowerCase();
  const nomeDep = (id: string | null) => deps.dados?.find((d) => d.id === id)?.nome ?? '';
  const lista = (cols.dados ?? [])
    .filter((c) => c.ativo || marcados.includes(c.id))
    .filter((c) => !termo || `${c.nome} ${nomeDep(c.departamento_id)}`.toLowerCase().includes(termo))
    .sort((a, b) => Number(marcados.includes(b.id)) - Number(marcados.includes(a.id)));
  return (
    <fieldset className="campo-grupo">
      <legend>Colaboradores da equipe ({marcados.length} {marcados.length === 1 ? 'escolhido' : 'escolhidos'})</legend>
      <p className="apoio">Com alguém marcado aqui, o gestor vê só estas pessoas, de qualquer departamento. Sem ninguém marcado, ele vê todos dos departamentos acima.</p>
      <label className="campo"><span className="sr">Buscar colaborador</span><input type="search" placeholder="Buscar por nome ou departamento" value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /></label>
      <div className="lista-marcar">
        {lista.map((c) => <label className="opcao" key={c.id}><input type="checkbox" checked={marcados.includes(c.id)} onChange={(e) => aoMudar(e.target.checked ? [...marcados, c.id] : marcados.filter((x) => x !== c.id))} /><span>{c.nome}{!c.ativo && ' (inativo)'}<small className="apoio"> {nomeDep(c.departamento_id)}</small></span></label>)}
        {cols.dados && !lista.length && <p className="vazio">Nenhum colaborador encontrado.</p>}
      </div>
    </fieldset>
  );
}

type Vinculo = { treinamento_id: string; substituto_id: string | null };
type PessoaAcesso = { id: string; nome: string; perfil: Perfil; ativo: boolean; tambem_instrutor: boolean };
const aplicaTreinamentos = (o: OpcaoAcesso) => o === 'admin_instrutor' || o === 'instrutor' || o === 'gestor';

// Treinamentos que a pessoa aplica e quem a substitui em cada um.
function EscolherTreinamentos({ usuarioId, marcados, pessoas, aoMudar }: { usuarioId?: string; marcados: Vinculo[]; pessoas: PessoaAcesso[]; aoMudar: (v: Vinculo[]) => void }) {
  const treinos = useDados(async () => (await supabase.from('treinamentos').select('id, nome, ativo').order('nome')).data ?? []);
  const [busca, setBusca] = useState('');
  const termo = busca.trim().toLowerCase();
  const doVinculo = (id: string) => marcados.find((m) => m.treinamento_id === id);
  const candidatos = pessoas.filter((p) => p.ativo && p.id !== usuarioId && (p.perfil === 'instrutor' || p.perfil === 'gestor' || (p.perfil === 'admin' && p.tambem_instrutor)));
  const lista = (treinos.dados ?? [])
    .filter((t) => t.ativo || doVinculo(t.id))
    .filter((t) => !termo || t.nome.toLowerCase().includes(termo))
    .sort((a, b) => Number(!!doVinculo(b.id)) - Number(!!doVinculo(a.id)));
  const trocar = (id: string, v: Vinculo | null) => aoMudar(v ? (doVinculo(id) ? marcados.map((m) => (m.treinamento_id === id ? v : m)) : [...marcados, v]) : marcados.filter((m) => m.treinamento_id !== id));
  return (
    <fieldset className="campo-grupo">
      <legend>Treinamentos que aplica ({marcados.length})</legend>
      <p className="apoio">Marque os treinamentos e indique quem aplica no lugar desta pessoa. Eles aparecem como sugestão no Planejar.</p>
      <label className="campo"><span className="sr">Buscar treinamento</span><input type="search" placeholder="Buscar treinamento" value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /></label>
      <div className="lista-marcar lista-treinos">
        {lista.map((t) => {
          const v = doVinculo(t.id);
          return (
            <div className="treino-vinculo" key={t.id}>
              <label className="opcao"><input type="checkbox" checked={!!v} onChange={(e) => trocar(t.id, e.target.checked ? { treinamento_id: t.id, substituto_id: null } : null)} /><span>{t.nome}{!t.ativo && ' (inativo)'}</span></label>
              {v && (
                <label className="campo treino-substituto"><span>Substituto</span>
                  <select value={v.substituto_id ?? ''} onChange={(e) => trocar(t.id, { ...v, substituto_id: e.target.value || null })}>
                    <option value="">Sem substituto</option>
                    {candidatos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                    {v.substituto_id && !candidatos.some((p) => p.id === v.substituto_id) && <option value={v.substituto_id}>{pessoas.find((p) => p.id === v.substituto_id)?.nome ?? 'Acesso removido'} (não pode substituir)</option>}
                  </select>
                </label>
              )}
            </div>
          );
        })}
        {treinos.dados && !lista.length && <p className="vazio">Nenhum treinamento encontrado.</p>}
      </div>
      {!candidatos.length && <p className="apoio">Ainda não há outros acessos com perfil de instrutor para escolher como substituto.</p>}
    </fieldset>
  );
}

function EditarAcesso({ u, pessoas, colaboradores, aoFechar, aoSalvar }: { u: Acesso; pessoas: PessoaAcesso[]; colaboradores: { id: string; nome: string; ativo: boolean }[]; aoFechar: () => void; aoSalvar: () => void }) {
  const deps = useDados(async () => (await supabase.from('departamentos').select('id, nome, ativo').order('nome')).data ?? []);
  const atuais = useDados(async () => (await supabase.from('usuarios_departamentos').select('departamento_id').eq('usuario_id', u.id)).data ?? []);
  const equipeAtual = useDados(async () => (await supabase.from('usuarios_colaboradores').select('colaborador_id').eq('usuario_id', u.id)).data ?? []);
  const [equipe, setEquipe] = useState<string[] | null>(null);
  const equipeMarcada = equipe ?? (equipeAtual.dados ?? []).map((x) => x.colaborador_id as string);
  const treinosAtuais = useDados(async () => (await supabase.from('instrutores_treinamento').select('treinamento_id, substituto_id').eq('usuario_id', u.id)).data ?? []);
  const [treinos, setTreinos] = useState<Vinculo[] | null>(null);
  const treinosMarcados = treinos ?? ((treinosAtuais.dados ?? []) as Vinculo[]);
  const [nome, setNome] = useState(u.nome); const [email, setEmail] = useState(u.email); const [opcao, setOpcao] = useState<OpcaoAcesso>(opcaoDe(u.perfil, u.tambem_instrutor)); const perfil = perfilDa(opcao); const [col, setCol] = useState(u.colaborador_id ?? ''); const [sel, setSel] = useState<string[] | null>(null);
  const marcados = sel ?? (atuais.dados ?? []).map((d) => d.departamento_id as string);
  const opcoes = colaboradores.filter((c) => c.ativo || c.id === u.colaborador_id);
  return (
    <FormDialogo titulo="Editar acesso" rotulo="Salvar" aoFechar={aoFechar} desabilitar={atuais.carregando || equipeAtual.carregando || treinosAtuais.carregando} aoEnviar={async () => { await chamar({ acao: 'editar', usuario_id: u.id, nome, email, perfil, tambem_instrutor: opcao !== 'admin', colaborador_id: col || null, departamentos: marcados, equipe: equipeMarcada, treinamentos: aplicaTreinamentos(opcao) ? treinosMarcados : [] }); aoSalvar(); }}>
      <Campo rotulo="Nome"><input required value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
      <Campo rotulo="E-mail"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Campo>
      {email.trim().toLowerCase() !== u.email && <p className="apoio">A pessoa passa a entrar com o novo e-mail. As turmas em que ela é instrutora acompanham a troca.</p>}
      <SelecaoPerfil valor={opcao} aoMudar={setOpcao} />
      <Campo rotulo="Cadastro desta pessoa"><select value={col} onChange={(e) => setCol(e.target.value)}><option value="">Sem vínculo</option>{opcoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Campo>
      <p className="apoio">{ajudaCadastro}</p>
      {perfil === 'gestor' && <fieldset className="campo-grupo"><legend>Departamentos</legend><p className="apoio">Vale só quando nenhum colaborador é escolhido na equipe abaixo. Nesse caso, quem entrar nestes departamentos aparece para o gestor sozinho.</p><div className="lista-marcar">{(deps.dados ?? []).filter((d) => d.ativo || marcados.includes(d.id)).map((d) => <label className="opcao" key={d.id}><input type="checkbox" checked={marcados.includes(d.id)} onChange={(e) => setSel(e.target.checked ? [...marcados, d.id] : marcados.filter((x) => x !== d.id))} />{d.nome}</label>)}</div></fieldset>}
      {perfil === 'gestor' && <EscolherEquipe marcados={equipeMarcada} aoMudar={setEquipe} />}
      {aplicaTreinamentos(opcao) && <EscolherTreinamentos usuarioId={u.id} marcados={treinosMarcados} pessoas={pessoas} aoMudar={setTreinos} />}
    </FormDialogo>
  );
}

function NovoAcesso({ pessoas, aoFechar, aoCriar }: { pessoas: PessoaAcesso[]; aoFechar: () => void; aoCriar: (texto: string) => void }) {
  const cols = useDados(async () => (await supabase.from('colaboradores').select('id, nome, email').eq('ativo', true).order('nome')).data ?? []);
  const deps = useDados(async () => (await supabase.from('departamentos').select('id, nome').eq('ativo', true).order('nome')).data ?? []);
  const [nome, setNome] = useState(''); const [email, setEmail] = useState(''); const [opcao, setOpcao] = useState<OpcaoAcesso>('colaborador'); const perfil = perfilDa(opcao); const [col, setCol] = useState(''); const [sel, setSel] = useState<string[]>([]); const [equipe, setEquipe] = useState<string[]>([]); const [treinos, setTreinos] = useState<Vinculo[]>([]); const [mandar, setMandar] = useState(true);
  return (
    <FormDialogo titulo="Novo acesso" rotulo="Criar acesso" aoFechar={aoFechar} aoEnviar={async () => { await chamar({ acao: 'criar', nome, email, perfil, tambem_instrutor: opcao !== 'admin', colaborador_id: col || null, departamentos: sel, equipe, treinamentos: aplicaTreinamentos(opcao) ? treinos : [] }); let texto = 'Acesso criado. Envie o e-mail de acesso quando quiser, pela lista.';
        if (mandar) { const { data: u } = await supabase.from('usuarios').select('id').eq('email', email.trim().toLowerCase()).maybeSingle(); if (u) { await rpc('enviar_email_acesso', { p_usuarios: [u.id] }); texto = 'Acesso criado. O e-mail de acesso entrou na fila e sai na próxima rodada do n8n.'; } }
        aoCriar(texto); }}>
      <Campo rotulo="Cadastro desta pessoa (opcional)"><select value={col} onChange={(e) => { const c = cols.dados?.find((x) => x.id === e.target.value); setCol(e.target.value); if (c) { setNome(c.nome); setEmail(c.email ?? ''); } }}><option value="">Sem vínculo</option>{(cols.dados ?? []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Campo>
      <p className="apoio">{ajudaCadastro}</p>
      <Campo rotulo="Nome"><input required value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
      <Campo rotulo="E-mail"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Campo>
      <SelecaoPerfil valor={opcao} aoMudar={setOpcao} />
      <label className="opcao"><input type="checkbox" checked={mandar} onChange={(e) => setMandar(e.target.checked)} />Enviar o e-mail de acesso ao criar</label>
      {perfil === 'gestor' && <fieldset className="campo-grupo"><legend>Departamentos</legend><p className="apoio">Vale só quando nenhum colaborador é escolhido na equipe abaixo. Nesse caso, quem entrar nestes departamentos aparece para o gestor sozinho.</p><div className="lista-marcar">{(deps.dados ?? []).map((d) => <label className="opcao" key={d.id}><input type="checkbox" checked={sel.includes(d.id)} onChange={(e) => setSel(e.target.checked ? [...sel, d.id] : sel.filter((x) => x !== d.id))} />{d.nome}</label>)}</div></fieldset>}
      {perfil === 'gestor' && <EscolherEquipe marcados={equipe} aoMudar={setEquipe} />}
      {aplicaTreinamentos(opcao) && <EscolherTreinamentos marcados={treinos} pessoas={pessoas} aoMudar={setTreinos} />}
    </FormDialogo>
  );
}

type Regra = { chave: string; valor: string; descricao: string; rotulo: string | null; grupo: string | null; tipo: 'inteiro' | 'data' | 'url' | 'lista'; minimo: number | null; maximo: number | null; unidade: string | null; ordem: number };

function Regras() {
  const l = useDados(async () => ((await supabase.from('parametros').select('*').order('ordem')).data ?? []) as Regra[]);
  const editaveis = (l.dados ?? []).filter((r) => r.tipo !== 'lista' && r.grupo);
  const grupos = ['Planejamento', 'Reciclagem', 'Avaliação de Eficácia', 'Colaboradores', 'E-mails'].filter((g) => editaveis.some((r) => r.grupo === g));
  return (
    <div className="regras">
      {l.erro && <Mensagem tipo="erro">{l.erro}</Mensagem>}
      {l.carregando && !l.dados && <Carregando />}
      {grupos.map((g) => (
        <section key={g} className="regras-grupo">
          <h2>{g}</h2>
          {editaveis.filter((r) => r.grupo === g).map((r) => <LinhaRegra key={r.chave} r={r} aoSalvar={() => void l.recarregar()} />)}
        </section>
      ))}
    </div>
  );
}

function LinhaRegra({ r, aoSalvar }: { r: Regra; aoSalvar: () => void }) {
  const [valor, setValor] = useState(r.valor);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => setValor(r.valor), [r.valor]);
  async function salvar() {
    setSalvando(true); setMsg(null);
    const { error } = await supabase.from('parametros').update({ valor: valor.trim() }).eq('chave', r.chave);
    setSalvando(false);
    if (error) { setMsg({ tipo: 'erro', texto: error.message }); return; }
    setMsg({ tipo: 'ok', texto: 'Salvo.' });
    aoSalvar();
  }
  const id = `regra-${r.chave}`;
  return (
    <div className="regra">
      <div className="regra-texto"><label htmlFor={id}>{r.rotulo ?? r.chave}</label><small>{r.descricao}</small></div>
      <div className="regra-campo">
        <input id={id} type={r.tipo === 'inteiro' ? 'number' : r.tipo === 'data' ? 'date' : 'url'} min={r.minimo ?? undefined} max={r.maximo ?? undefined} value={valor} onChange={(e) => { setValor(e.target.value); setMsg(null); }} />
        {r.unidade && <span>{r.unidade}</span>}
        <button className="botao botao-secundario botao-pequeno" type="button" style={{ visibility: valor.trim() === r.valor ? 'hidden' : 'visible' }} disabled={salvando} onClick={() => void salvar()}>Salvar</button>
      </div>
      {msg && <p className={msg.tipo === 'ok' ? 'regra-ok' : 'regra-erro'} role={msg.tipo === 'erro' ? 'alert' : 'status'}>{msg.texto}</p>}
    </div>
  );
}

type Modelo = { tipo: string; nome: string; quando: string; para: string; assunto: string; corpo: string; ativo: boolean; ordem: number };
const campos: [string, string][] = [['{treinamento}', 'Código de Ética'], ['{data}', '25/11/2026'], ['{horario}', '09:00 às 10:00'], ['{inicio}', '09:00'], ['{sala}', 'Time Forte'], ['{participantes}', 'Analista - Maria Silva\nAssistente - João Souza'], ['{link}', '[Acessar o portal]']];
const camposAcesso: [string, string][] = [['{nome}', 'Maria'], ['{perfil}', 'Instrutor'], ['{email}', 'nome.sobrenome@emais.com'], ['{o_que_voce_faz}', 'No portal, você confirma a agenda dos treinamentos que aplica, registra a presença dos participantes e acompanha o seu calendário.'], ['{link}', 'https://emais-treinamentos.github.io/portal-treinamentos/']];
const camposDo = (tipo?: string) => (tipo === 'acesso_portal' ? camposAcesso : campos);
const preencher = (t: string, tipo?: string) => camposDo(tipo).reduce((s, [c, v]) => s.split(c).join(v), t);

function ModelosEmail() {
  const l = useDados(async () => ((await supabase.from('modelos_email').select('*').order('ordem')).data ?? []) as Modelo[]);
  const [sel, setSel] = useState<string | null>(null);
  const atual = (l.dados ?? []).find((m) => m.tipo === sel) ?? l.dados?.[0];
  return (
    <>
      {l.erro && <Mensagem tipo="erro">{l.erro}</Mensagem>}
      {l.carregando && !l.dados && <Carregando />}
      {!!l.dados?.length && atual && (
        <div className={`mestre-detalhe ${sel ? 'com-selecao' : 'sem-selecao'}`}>
          <div className="lista-turmas">
            {l.dados.map((m) => (
              <button key={m.tipo} type="button" className="item-lista item-modelo" aria-current={atual.tipo === m.tipo} onClick={() => setSel(m.tipo)}>
                <span><strong>{m.nome}</strong><small>Para: {m.para}. {m.quando}.</small></span>
                {!m.ativo && <small>Desligado</small>}
              </button>
            ))}
          </div>
          <div>{sel && <VoltarLista key={sel} aoVoltar={() => setSel(null)} />}<FormModelo key={atual.tipo} m={atual} aoSalvar={() => void l.recarregar()} /></div>
        </div>
      )}
    </>
  );
}

function FormModelo({ m, aoSalvar }: { m: Modelo; aoSalvar: () => void }) {
  const [assunto, setAssunto] = useState(m.assunto);
  const [corpo, setCorpo] = useState(m.corpo);
  const [ativo, setAtivo] = useState(m.ativo);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const mudou = assunto !== m.assunto || corpo !== m.corpo || ativo !== m.ativo;
  async function salvar() {
    setSalvando(true); setMsg(null);
    const { error } = await supabase.from('modelos_email').update({ assunto, corpo, ativo }).eq('tipo', m.tipo);
    setSalvando(false);
    if (error) { setMsg({ tipo: 'erro', texto: error.message }); return; }
    setMsg({ tipo: 'ok', texto: 'Salvo. O próximo envio já usa este texto.' });
    aoSalvar();
  }
  return (
    <div className="modelo-form">
      {msg && <Mensagem tipo={msg.tipo} aoFechar={() => setMsg(null)}>{msg.texto}</Mensagem>}
      <label className="opcao"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} /> Enviar este e-mail</label>
      <Campo rotulo="Assunto"><input value={assunto} onChange={(e) => setAssunto(e.target.value)} /></Campo>
      <Campo rotulo="Texto"><textarea rows={14} value={corpo} onChange={(e) => setCorpo(e.target.value)} /></Campo>
      <p className="modelo-campos">Campos: {camposDo(m.tipo).map(([c]) => <code key={c}>{c}</code>)}</p>
      <div className="linha-acoes"><button className="botao" type="button" disabled={salvando || !mudou} onClick={() => void salvar()}>Salvar</button></div>
      <section className="modelo-previa" aria-label="Exemplo do e-mail">
        <h2>Exemplo</h2>
        <p><strong>{preencher(assunto, m.tipo)}</strong></p>
        <p className="modelo-corpo">{preencher(corpo, m.tipo)}</p>
      </section>
    </div>
  );
}
