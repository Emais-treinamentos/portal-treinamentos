import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pagina, Mensagem, VoltarLista } from '../componentes/Pagina';
import { Carregando } from '../componentes/Carregando';
import { Campo, Farol } from '../componentes/Pecas';
import { dataBR, hora, nomesAcao, nomesMovimentacao, nomesStatus, rpc, textoErro, useDados, type SituacaoColaborador } from '../lib/api';
import { gerarTermoDispensa } from '../lib/documentos';

type Linha = { colaborador_id: string; nome: string; cargo_atual: string; cargo_anterior: string; data_movimentacao: string; decisao: string | null; decidido_em: string | null };
type TurmaAberta = { turma_id: string; treinamento_id: string; treinamento: string; data: string; hora: string | null; status: string; sala: string | null; instrutor_email: string; primeira: boolean; conflito: string | null };
type ParaReciclagem = { turmas: TurmaAberta[]; sem_turma: string[]; ja_incluido: { treinamento: string; data: string; hora: string | null }[] };
type Sugestao = { acao_sugerida: string; treinamentos_parcial: string[]; tempo_empresa_meses: number; movimentacao_recente: boolean; matriz_atual: { id: string; nome: string; eh_politica: boolean }[] };

export function Movimentacoes() {
  const lista = useDados(() => rpc<Linha[]>('movimentacoes_pendentes'));
  const [params] = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('colaborador'));
  const [concluida, setConcluida] = useState<{ nome: string; colaborador_id: string; acao: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const pendentes = (lista.dados ?? []).filter((l) => !l.decisao);
  const feitas = (lista.dados ?? []).filter((l) => l.decisao);
  const linha = lista.dados?.find((l) => l.colaborador_id === sel);
  const item = (l: Linha) => (
    <button key={l.colaborador_id} type="button" className="item-lista" aria-current={sel === l.colaborador_id} onClick={() => { setSel(l.colaborador_id); setConcluida(null); }}>
      <Farol cor={l.decisao ? 'verde' : 'amarelo'} />
      <span><strong>{l.nome}</strong><small>{l.cargo_anterior} para {l.cargo_atual}</small></span>
      <small>{l.decisao ? nomesAcao[l.decisao] : dataBR(l.data_movimentacao)}</small>
    </button>
  );
  return (
    <Pagina titulo="Reciclagem" apoio="Quem mudou de cargo: classifique, confira a sugestão e confirme. Na total e na parcial, inclua a pessoa nas turmas já abertas. O que não tiver turma vai para Planejar Treinamentos.">
      {lista.erro && <Mensagem tipo="erro">{lista.erro}</Mensagem>}
      {erro && <Mensagem tipo="erro" aoFechar={() => setErro(null)}>{erro}</Mensagem>}
      {concluida && (
        <Mensagem tipo="ok" aoFechar={() => setConcluida(null)}>
          {concluida.nome}: classificação concluída como {nomesAcao[concluida.acao]}. {concluida.acao === 'dispensa' ? <button className="link botao-link" type="button" onClick={() => void baixarTermo(concluida.colaborador_id).catch((e) => setErro(textoErro(e)))}>Baixar Termo de Dispensa</button> : 'Confira abaixo as turmas abertas em que a pessoa pode entrar.'}
        </Mensagem>
      )}
      {lista.carregando && !lista.dados && <Carregando />}
      <div className={`mestre-detalhe ${linha ? 'com-selecao' : 'sem-selecao'}`}>
        <div>
          <p className="grupo-titulo">A classificar ({pendentes.length})</p>
          <div className="lista-turmas">{pendentes.map(item)}{lista.dados && !pendentes.length && <p className="vazio">Nada a classificar.</p>}</div>
          {!!feitas.length && <><p className="grupo-titulo">Classificadas ({feitas.length})</p><div className="lista-turmas">{feitas.map(item)}</div></>}
        </div>
        {linha ? <div><VoltarLista key={linha.colaborador_id} aoVoltar={() => setSel(null)} /><Classificar key={linha.colaborador_id + (linha.decidido_em ?? '')} l={linha} aoConcluir={(acao) => { setConcluida({ nome: linha.nome, colaborador_id: linha.colaborador_id, acao }); if (acao === 'dispensa') setSel(null); void lista.recarregar(); window.scrollTo({ top: 0 }); }} /></div> : <p className="vazio">Escolha uma pessoa.</p>}
      </div>
    </Pagina>
  );
}

const baixarTermo = (id: string) => rpc<SituacaoColaborador>('situacao_colaborador', { p_colaborador: id }).then(gerarTermoDispensa);

function Classificar({ l, aoConcluir }: { l: Linha; aoConcluir: (acao: string) => void }) {
  const [alterando, setAlterando] = useState(false);
  const [tipo, setTipo] = useState('');
  const [sug, setSug] = useState<Sugestao | null>(null);
  const [acao, setAcao] = useState('');
  const [parcial, setParcial] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  async function escolher(t: string) {
    setTipo(t); setSug(null); setErro(null);
    if (!t) return;
    try {
      const s = await rpc<Sugestao>('sugerir_reciclagem', { p_colaborador: l.colaborador_id, p_tipo: t });
      setSug(s); setAcao(s.acao_sugerida); setParcial(s.treinamentos_parcial);
    } catch (e) { setErro(textoErro(e)); }
  }
  async function confirmar() {
    setErro(null);
    try {
      await rpc('confirmar_reciclagem', { p_colaborador: l.colaborador_id, p_tipo: tipo, p_acao: acao, p_treinamentos: parcial });
      aoConcluir(acao);
    } catch (e) { setErro(textoErro(e)); }
  }
  const concluida = !!l.decisao && !alterando;
  return (
    <aside className="painel">
      <h2>{l.nome}</h2>
      <dl className="dados">
        <div><dt>Cargo anterior</dt><dd>{l.cargo_anterior}</dd></div>
        <div><dt>Cargo atual</dt><dd>{l.cargo_atual}</dd></div>
        <div><dt>Movimentação</dt><dd>{dataBR(l.data_movimentacao)}</dd></div>
      </dl>
      {concluida && (
        <>
          <p className="aviso aviso-ok" role="status">Classificação concluída: <strong>{nomesAcao[l.decisao!]}</strong>, em {dataBR(l.decidido_em)}.</p>
          {erro && <p className="aviso aviso-erro" role="alert">{erro}</p>}
          <div className="linha-acoes">
            {l.decisao === 'dispensa' && <button className="botao" type="button" onClick={() => void baixarTermo(l.colaborador_id).catch((e) => setErro(textoErro(e)))}>Baixar Termo de Dispensa</button>}
            <button className="botao botao-secundario" type="button" onClick={() => setAlterando(true)}>Alterar classificação</button>
          </div>
          {l.decisao !== 'dispensa' && <IncluirNasTurmas colaborador={l.colaborador_id} />}
        </>
      )}
      {!concluida && (
        <>
          {l.decisao && <p className="aviso aviso-info">Decisão atual: {nomesAcao[l.decisao]}, em {dataBR(l.decidido_em)}. Uma nova confirmação substitui esta.</p>}
      <Campo rotulo="Tipo de movimentação"><select value={tipo} onChange={(e) => void escolher(e.target.value)}><option value="">Escolha</option>{Object.entries(nomesMovimentacao).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
      {erro && <p className="aviso aviso-erro" role="alert">{erro}</p>}
      {sug && (
        <>
          <p className="aviso aviso-info">Sugestão do sistema: <strong>{nomesAcao[sug.acao_sugerida]}</strong>. {sug.tempo_empresa_meses} meses de empresa, movimentação {sug.movimentacao_recente ? 'recente' : 'não recente'}.</p>
          <Campo rotulo="Ação final"><select value={acao} onChange={(e) => setAcao(e.target.value)}>{Object.entries(nomesAcao).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
          {acao === 'parcial' && (
            <fieldset className="campo-grupo"><legend>Treinamentos da reciclagem</legend>
              {sug.matriz_atual.map((t) => <label className="opcao" key={t.id}><input type="checkbox" checked={parcial.includes(t.id)} onChange={(e) => setParcial(e.target.checked ? [...parcial, t.id] : parcial.filter((x) => x !== t.id))} />{t.nome}{t.eh_politica ? ' (política)' : ''}</label>)}
            </fieldset>
          )}
          <div className="linha-acoes"><button className="botao" type="button" onClick={() => void confirmar()}>Confirmar classificação</button></div>
        </>
      )}
          {alterando && <div className="linha-acoes"><button className="botao botao-discreto" type="button" onClick={() => setAlterando(false)}>Cancelar alteração</button></div>}
        </>
      )}
    </aside>
  );
}

// Depois da classificação: turmas já abertas que atendem a reciclagem. Só o que não tem turma fica para planejar.
function IncluirNasTurmas({ colaborador }: { colaborador: string }) {
  const dados = useDados(() => rpc<ParaReciclagem>('turmas_para_reciclagem', { p_colaborador: colaborador }), [colaborador]);
  const [marcadas, setMarcadas] = useState<string[] | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const d = dados.dados;
  const sel = marcadas ?? (d?.turmas ?? []).filter((t) => t.primeira && !t.conflito).map((t) => t.turma_id);
  function marcar(t: TurmaAberta, sim: boolean) {
    const outras = (d?.turmas ?? []).filter((x) => x.treinamento_id === t.treinamento_id).map((x) => x.turma_id);
    setMarcadas(sim ? [...sel.filter((id) => !outras.includes(id)), t.turma_id] : sel.filter((id) => id !== t.turma_id));
  }
  async function incluir() {
    setErro(null); setOk(null); setEnviando(true);
    try {
      const n = await rpc<number>('incluir_em_turmas', { p_colaborador: colaborador, p_turmas: sel });
      setOk(`Incluída em ${n} turma${n > 1 ? 's' : ''}. A pessoa recebe a convocação por e-mail. Os instrutores não recebem nada.`);
      setMarcadas(null);
      await dados.recarregar();
    } catch (e) { setErro(textoErro(e)); } finally { setEnviando(false); }
  }
  if (dados.erro) return <p className="aviso aviso-erro" role="alert">{dados.erro}</p>;
  if (!d) return <Carregando />;
  return (
    <section className="reciclagem-turmas">
      <h3>Próximo passo: turmas</h3>
      {ok && <p className="aviso aviso-ok" role="status">{ok}</p>}
      {erro && <p className="aviso aviso-erro" role="alert">{erro}</p>}
      {!!d.turmas.length && (
        <fieldset className="campo-grupo"><legend>Turmas abertas para estes treinamentos</legend>
          <p className="apoio">Já vêm marcadas as primeiras turmas de cada treinamento. Desmarque o que não quiser.</p>
          {d.turmas.map((t) => (
            <label className="opcao opcao-turma" key={t.turma_id}>
              <input type="checkbox" checked={sel.includes(t.turma_id)} onChange={(e) => marcar(t, e.target.checked)} />
              <span><strong>{t.treinamento}</strong><small>{dataBR(t.data)}{t.hora ? ` às ${hora(t.hora)}` : ', horário a confirmar'}{t.sala ? `, ${t.sala}` : ''}. {nomesStatus[t.status] ?? t.status}.</small>
                {t.conflito && <small className="texto-alerta">Mesmo horário de: {t.conflito}</small>}</span>
            </label>
          ))}
          <div className="linha-acoes"><button className="botao" type="button" disabled={!sel.length || enviando} onClick={() => void incluir()}>{enviando ? 'Incluindo...' : `Incluir nas turmas marcadas (${sel.length})`}</button></div>
        </fieldset>
      )}
      {!d.turmas.length && !d.sem_turma.length && !d.ja_incluido.length && <p className="vazio">Nenhum treinamento a fazer nesta reciclagem.</p>}
      {!!d.sem_turma.length && (
        <div className="aviso aviso-info"><p>Sem turma aberta. Estes ficam para <strong>Planejar Treinamentos</strong>:</p><ul>{d.sem_turma.map((n) => <li key={n}>{n}</li>)}</ul></div>
      )}
      {!!d.ja_incluido.length && (
        <details><summary>Já incluída ({d.ja_incluido.length})</summary><ul>{d.ja_incluido.map((j) => <li key={j.treinamento + j.data}>{j.treinamento}: {dataBR(j.data)}{j.hora ? ` às ${hora(j.hora)}` : ''}</li>)}</ul></details>
      )}
    </section>
  );
}
