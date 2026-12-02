import { useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Pagina, Mensagem } from '../componentes/Pagina';
import { Carregando } from '../componentes/Carregando';
import { Icone, Rosto, type NomeIcone } from '../componentes/Pecas';
import { dataBR, nomesStatus, rpc, useDados } from '../lib/api';
import { useSessao } from '../lib/sessao';

type ItemFila = { grupo: string; urgente: boolean; titulo: string; detalhe: string | null; turma_id: string | null; colaborador_id: string | null; solicitacao_id: string | null };
type Planejar = { treinamento_id: string; treinamento: string; pessoas: { colaborador_id: string; nome: string }[]; cargos: { cargo_id: string }[] };
type Ind = { verde: number; amarelo: number; vermelho: number; obrigatorios: number; realizados: number; colaboradores: number; horas_homem: number; por_departamento: { departamento: string; obrigatorios: number; realizados: number }[]; por_mes: { mes: string; turmas: number; presentes: number }[] };
type TurmaResumo = { id: string; treinamento: string; status: string; etapa: string; data: string | null; hora: string | null };
type PessoaResumo = { cargo: string | null; ativo: boolean; pendentes: number };

const acoes: Record<string, string> = { eficacia: 'Avaliar', assinatura: 'Baixar', solicitacao: 'Decidir', replanejar: 'Replanejar', envio: 'Ver', presenca: 'Ver turma', formalizar: 'Formalizar', movimentacao: 'Classificar', sem_resposta: 'Ver turma' };
const ordem = ['eficacia', 'assinatura', 'solicitacao', 'replanejar', 'envio', 'presenca', 'formalizar', 'movimentacao'];

export function Inicio() {
  const { usuario, perfilAtivo } = useSessao();
  if (perfilAtivo === 'gestor') return <Navigate to="/colaboradores" replace />;
  if (perfilAtivo === 'colaborador') return <Navigate to="/meu-calendario" replace />;
  if (perfilAtivo === 'instrutor') return <Navigate to="/agenda" replace />;
  return <Painel nome={usuario?.nome ?? ''} />;
}

function destino(i: ItemFila) {
  if (i.grupo === 'envio') return '/acessos?aba=envios';
  if (i.grupo === 'eficacia') return `/eficacia?colaborador=${i.colaborador_id}`;
  if (i.grupo === 'assinatura') return `/lista-presenca?colaborador=${i.colaborador_id}`;
  if (i.turma_id) return `/turmas?turma=${i.turma_id}`;
  if (i.grupo === 'movimentacao') return `/reciclagem?colaborador=${i.colaborador_id}`;
  return '/turmas?etapa=a_planejar';
}

function saudacao() {
  const h = new Date().getHours();
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

function resumo(semTurma: number, assuntos: number) {
  if (!semTurma && !assuntos) return 'Tudo em dia por aqui.';
  const a = semTurma ? (semTurma === 1 ? '1 pessoa está sem turma' : `${semTurma} pessoas estão sem turma`) : '';
  const b = assuntos ? (assuntos === 1 ? '1 assunto aguarda você' : `${assuntos} assuntos aguardam você`) : '';
  return `${[a, b].filter(Boolean).join(' e ')}.`;
}

function Painel({ nome }: { nome: string }) {
  const fila = useDados(() => rpc<ItemFila[]>('fila_inicio'));
  const planejar = useDados(() => rpc<Planejar[]>('a_planejar'));
  const ind = useDados(() => rpc<Ind>('indicadores'));
  const turmas = useDados(() => rpc<TurmaResumo[]>('listar_turmas'));
  const pessoas = useDados(() => rpc<PessoaResumo[]>('painel_colaboradores'));
  // Filtro de período: consolidado ou um mês. Muda os números de período; os de situação são sempre a posição de hoje.
  const [mes, setMes] = useState('');
  const remarc = useDados(() => rpc<Remarcacoes>('indicador_remarcacoes', { p_dias: 365, p_mes: mes || null }), [mes]);
  const periodo = useDados(() => rpc<Periodo>('indicadores_periodo', { p_mes: mes || null }), [mes]);
  const erro = fila.erro ?? planejar.erro ?? ind.erro ?? turmas.erro ?? pessoas.erro;
  const pronto = fila.dados && planejar.dados && ind.dados && turmas.dados && pessoas.dados;
  const aguardam = (fila.dados ?? []).filter((i) => ordem.includes(i.grupo)).sort((a, b) => ordem.indexOf(a.grupo) - ordem.indexOf(b.grupo));
  const comInstrutor = (fila.dados ?? []).filter((i) => i.grupo === 'sem_resposta');
  const vAguardam = useVerMais(aguardam);
  const vInstrutor = useVerMais(comInstrutor);
  const vPlanejar = useVerMais(planejar.dados ?? []);
  return (
    <Pagina titulo={`${saudacao()}, ${nome.split(' ')[0]}`} apoio={pronto ? resumo(ind.dados!.vermelho, aguardam.length) : undefined}>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      {!pronto && !erro && <Carregando />}
      {pronto && (
        <>
          <Situacao d={ind.dados!} />
          <FiltroMes mes={mes} aoMudar={setMes} meses={mesesDisponiveis()} />
          <Numeros d={ind.dados!} atraso={emAtraso(turmas.dados ?? []).length} remarc={remarc.dados} periodo={periodo.dados} mes={mes} />
          <div className="inicio-colunas">
            <div className="inicio-coluna">
              <h2>Quem aguarda você</h2>
              {aguardam.length === 0 && <p className="vazio">Nada pendente. Bom trabalho.</p>}
              {vAguardam.itens.map((i, n) => <Tarefa i={i} key={n} />)}
              {vAguardam.botao}
              {comInstrutor.length > 0 && <h2>Aguardando instrutor</h2>}
              {vInstrutor.itens.map((i, n) => <Tarefa i={i} key={n} />)}
              {vInstrutor.botao}
            </div>
            <div className="inicio-coluna">
              <h2>Pessoas esperando turma</h2>
              {planejar.dados!.length === 0 && <p className="vazio">Ninguém esperando turma.</p>}
              {vPlanejar.itens.map((p) => (
                <div className="cartao-pessoa" key={p.treinamento_id}>
                  <span className="cartao-pessoa-texto">
                    <strong>{p.treinamento}</strong>
                    <small>{p.pessoas.length === 1 ? '1 pessoa' : `${p.pessoas.length} pessoas`}</small>
                  </span>
                  <span className="rostos">{p.pessoas.slice(0, 3).map((x) => <Rosto nome={x.nome} key={x.colaborador_id} />)}</span>
                  <Link to={`/planejar?cargos=${p.cargos.map((c) => c.cargo_id).join(',')}`}>Planejar</Link>
                </div>
              ))}
              {vPlanejar.botao}
            </div>
          </div>
          <Quadros d={ind.dados!} turmas={turmas.dados ?? []} pessoas={pessoas.dados ?? []} remarc={remarc.dados} mes={mes} />
        </>
      )}
    </Pagina>
  );
}

const hojeISO = () => { const a = new Date(); return new Date(a.getTime() - a.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fechada = (t: TurmaResumo) => ['realizada', 'encerrada', 'cancelada'].includes(t.status);
const emAtraso = (l: TurmaResumo[]) => l.filter((t) => !fechada(t) && !!t.data && (t.etapa === 'presenca' || t.data < hojeISO())).sort((a, b) => (a.data ?? '').localeCompare(b.data ?? ''));
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '0%');

// Listas do Dashboard mostram os 10 primeiros; o restante abre em "Ver mais".
const LIMITE = 10;
function useVerMais<T>(lista: T[]) {
  const [aberto, setAberto] = useState(false);
  const itens = aberto ? lista : lista.slice(0, LIMITE);
  const botao: ReactNode = lista.length > LIMITE
    ? <button className="link botao-link ver-mais" type="button" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>{aberto ? 'Ver menos' : `Ver mais (${lista.length - LIMITE})`}</button>
    : null;
  return { itens, botao };
}

// Remarcações feitas pelos instrutores: dentro do prazo (valem na hora) e pedidos de outro horário a Gente e Gestão.
type Remarcacoes = { dias: number; total: number; remarcacoes: number; recusas: number; cancelamentos: number; dentro_prazo: number; aprovadas: number; recusadas: number; em_analise: number;
  ranking: { instrutor: string; remarcacoes: number; recusas: number; cancelamentos: number; total: number; turmas: number; ultima: string }[] };

type Periodo = { mes: string | null; horas_homem: number; turmas: number; presencas: number; ausencias: number };

const nomeMes = (m: string) => { const [a, n] = m.split('-'); return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(n) - 1]}/${a}`; };
// Os 12 meses até o atual, do mais recente para o mais antigo.
function mesesDisponiveis() {
  const [a, m] = hojeISO().slice(0, 7).split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => { const d = new Date(a, m - 1 - i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
}

function FiltroMes({ mes, aoMudar, meses }: { mes: string; aoMudar: (m: string) => void; meses: string[] }) {
  return (
    <div className="filtro-mes">
      <label htmlFor="filtro-mes">Período</label>
      <select id="filtro-mes" value={mes} onChange={(e) => aoMudar(e.target.value)}>
        <option value="">Consolidado</option>
        {meses.map((m) => <option key={m} value={`${m}-01`}>{nomeMes(m)}</option>)}
      </select>
      <small>{mes ? 'Hora-homem e remarcações do mês escolhido. Os demais números são a posição de hoje.' : 'Hora-homem de todo o histórico e remarcações dos últimos 12 meses.'}</small>
    </div>
  );
}

function Numeros({ d, atraso, remarc, periodo, mes }: { d: Ind; atraso: number; remarc: Remarcacoes | null; periodo: Periodo | null; mes: string }) {
  const ref = mes ? `em ${nomeMes(mes.slice(0, 7))}` : '';
  const itens: [string, string | number, string][] = [
    ['Hora-Homem', Math.round(periodo?.horas_homem ?? d.horas_homem), mes ? `horas realizadas ${ref}` : 'horas realizadas, total'],
    ['Realizados / Previstos', `${d.realizados} / ${d.obrigatorios}`, 'treinamentos obrigatórios'],
    ['Pendências Críticas', atraso, 'treinamentos em atraso'],
    ['Colaboradores Ativos', d.colaboradores, 'pessoas'],
  ];
  if (remarc) itens.push(['Remarcações e Recusas', remarc.total, mes ? `dos instrutores ${ref}` : 'dos instrutores, em 12 meses']);
  return (
    <div className={itens.length > 4 ? 'cartoes cartoes-5' : 'cartoes'}>
      {itens.map(([r, v, a]) => <div className="cartao" key={r}><span className="cartao-rotulo">{r}</span><strong className="cartao-valor">{v}</strong><span className="cartao-apoio">{a}</span></div>)}
    </div>
  );
}

function Quadros({ d, turmas, pessoas, remarc, mes }: { d: Ind; turmas: TurmaResumo[]; pessoas: PessoaResumo[]; remarc: Remarcacoes | null; mes: string }) {
  const hoje = hojeISO();
  const vProximos = useVerMais(turmas.filter((t) => !fechada(t) && !!t.data && t.data >= hoje && t.etapa !== 'presenca').sort((a, b) => (a.data ?? '').localeCompare(b.data ?? '')));
  const vAtrasados = useVerMais(emAtraso(turmas));
  const porCargo = new Map<string, { pendentes: number; pessoas: number }>();
  pessoas.filter((p) => p.ativo && p.pendentes > 0 && p.cargo).forEach((p) => { const a = porCargo.get(p.cargo!) ?? { pendentes: 0, pessoas: 0 }; porCargo.set(p.cargo!, { pendentes: a.pendentes + Number(p.pendentes), pessoas: a.pessoas + 1 }); });
  const vCargos = useVerMais([...porCargo.entries()].sort((a, b) => b[1].pendentes - a[1].pendentes));
  const vMeses = useVerMais(d.por_mes);
  const tabelaTurmas = (l: TurmaResumo[], vazio: string) => (
    <div className="tabela-rolagem"><table className="tabela">
      <thead><tr><th>Treinamento</th><th>Data</th><th>Status</th></tr></thead>
      <tbody>{!l.length && <tr><td colSpan={3}>{vazio}</td></tr>}{l.map((t) => <tr key={t.id}><td><Link className="link" to={`/turmas?turma=${t.id}`}>{t.treinamento}</Link></td><td>{dataBR(t.data)}</td><td>{nomesStatus[t.status as keyof typeof nomesStatus] ?? t.status}</td></tr>)}</tbody>
    </table></div>
  );
  return (
    <div className="painel-grade">
      <section><h2>Próximos Treinamentos</h2>{tabelaTurmas(vProximos.itens, 'Nenhum treinamento futuro agendado.')}{vProximos.botao}</section>
      <section><h2>Treinamentos em Atraso</h2>{tabelaTurmas(vAtrasados.itens, 'Nenhum treinamento em atraso.')}{vAtrasados.botao}</section>
      <section><h2>Cargos com Maior Pendência</h2><div className="tabela-rolagem"><table className="tabela"><thead><tr><th>Cargo</th><th>Pendentes</th><th>Pessoas</th></tr></thead>
        <tbody>{!vCargos.itens.length && <tr><td colSpan={3}>Nenhuma pendência encontrada.</td></tr>}{vCargos.itens.map(([c, v]) => <tr key={c}><td>{c}</td><td>{v.pendentes}</td><td>{v.pessoas}</td></tr>)}</tbody></table></div>{vCargos.botao}</section>
      {remarc && <section className="painel-largo"><h2>Instrutores que Mais Remarcam ou Recusam{mes ? ` em ${nomeMes(mes.slice(0, 7))}` : ''}</h2><div className="tabela-rolagem"><table className="tabela"><thead><tr><th>Instrutor</th><th>Remarcações</th><th>Recusas</th><th>Cancelamentos</th><th>Total</th><th>Taxa</th></tr></thead>
        <tbody>{!remarc.ranking.length && <tr><td colSpan={6}>{mes ? `Nenhuma remarcação ou recusa em ${nomeMes(mes.slice(0, 7))}.` : 'Nenhuma remarcação ou recusa nos últimos 12 meses.'}</td></tr>}{remarc.ranking.map((x, n) => <tr key={x.instrutor + n}><td>{n + 1}. {x.instrutor}</td><td>{x.remarcacoes}</td><td>{x.recusas}</td><td>{x.cancelamentos}</td><td><strong>{x.total}</strong></td><td>{pct(x.total, x.turmas)}</td></tr>)}</tbody></table></div>
        <p className="apoio nota-tabela">Taxa: total sobre as turmas enviadas ao instrutor no período. Recusa é a agenda recusada pelo instrutor; cancelamento é o pedido de cancelar feito por ele. {remarc.remarcacoes ? `${remarc.dentro_prazo} das ${remarc.remarcacoes} remarcações foram dentro do prazo.` : ''}</p></section>}
      {!!d.por_mes.length && <section><h2>Últimos 12 Meses</h2><div className="tabela-rolagem"><table className="tabela"><thead><tr><th>Mês</th><th>Turmas</th><th>Presenças</th></tr></thead>
        <tbody>{vMeses.itens.map((x) => <tr key={x.mes}><td>{x.mes.split('-').reverse().join('/')}</td><td>{x.turmas}</td><td>{x.presentes}</td></tr>)}</tbody></table></div>{vMeses.botao}</section>}
    </div>
  );
}

function Situacao({ d }: { d: Ind }) {
  const pct = d.obrigatorios ? Math.round((d.realizados / d.obrigatorios) * 100) : 0;
  const faixas: [string, number, string][] = [['cor-dia', d.verde, 'em dia'], ['cor-andamento', d.amarelo, 'em andamento'], ['cor-sem', d.vermelho, 'sem turma']];
  return (
    <section className="situacao" aria-label="Situação das pessoas">
      <div className="situacao-numero">
        <span>Conformidade da equipe</span>
        <strong>{pct}%</strong>
        <span>{d.realizados} de {d.obrigatorios} treinamentos obrigatórios</span>
      </div>
      <div className="situacao-pessoas">
        <div className="situacao-barra" aria-hidden="true">
          {faixas.map(([c, v]) => (v ? <i className={c} style={{ flex: v }} key={c} /> : null))}
        </div>
        <div className="situacao-legenda">
          {faixas.map(([c, v, r]) => <span key={c}><i className={c} aria-hidden="true" /><strong>{v}</strong> {r}</span>)}
        </div>
      </div>
    </section>
  );
}

function Tarefa({ i }: { i: ItemFila }) {
  const corte = i.titulo.indexOf(': ');
  const titulo = corte > 0 ? i.titulo.slice(0, corte) : i.titulo;
  const acao = corte > 0 ? i.titulo.slice(corte + 2) : '';
  const texto = [acao && acao[0].toUpperCase() + acao.slice(1), i.detalhe].filter(Boolean).join(' · ');
  const icone: NomeIcone = i.grupo === 'envio' ? 'envios' : 'turmas';
  return (
    <div className="cartao-pessoa">
      {i.grupo === 'movimentacao' || i.grupo === 'assinatura' || i.grupo === 'eficacia' ? <Rosto nome={titulo} /> : <Rosto><Icone nome={icone} /></Rosto>}
      <span className="cartao-pessoa-texto">
        <strong>{titulo}{i.urgente && <span className="selo-urgente">Urgente</span>}</strong>
        <small>{texto}</small>
      </span>
      <Link to={destino(i)}>{acoes[i.grupo]}</Link>
    </div>
  );
}
