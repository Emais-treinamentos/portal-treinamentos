import { supabase } from '../lib/supabase';
import { Fragment, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pagina, Mensagem } from '../componentes/Pagina';
import { Carregando } from '../componentes/Carregando';
import { SeloSituacao } from '../componentes/Pecas';
import { cargaTexto, dataBR, rpc, textoErro, useDados, type SituacaoColaborador } from '../lib/api';
import { baixarDocumentoAssinatura, gerarF109, gerarGrade, gerarTermoDispensa, nomesResultado, type DocumentoAssinatura, type Eficacia } from '../lib/documentos';

type Linha = { id: string; nome: string; cargo: string | null; departamento: string | null; ativo: boolean; data_referencia: string | null; total: number; dispensados: number; realizados: number; pendentes: number; motivo: string };

type Pronta = { colaborador_id: string; nome: string; cargo: string | null; departamento: string | null; data_referencia: string | null; tipo: DocumentoAssinatura['tipo']; realizados: number; tem_email: boolean };
type Assinatura = { id: string; colaborador_id: string; tipo: DocumentoAssinatura['tipo']; status: string; solicitado_em: string; assinado_em: string | null; baixado_em: string | null };
const useAssinaturas = () => useDados(() => rpc<Assinatura[]>('assinaturas_lista'));
const nomeDoc = { termo_dispensa: 'Termo de Dispensa', lista_presenca: 'Lista de Presença (F.109)' };
const diasDesde = (d: string | null) => (d ? Math.floor((Date.now() - new Date(`${d.slice(0, 10)}T00:00:00`).getTime()) / 86400000) : null);
const lerAtivos = async () => Number((await supabase.from('parametros').select('valor').eq('chave', 'ativos_lista_dias').maybeSingle()).data?.valor) || 30;

export function ListaPresenca() {
  const janela = useDados(lerAtivos);
  const JANELA_ATIVOS = janela.dados ?? 30;
  const recente = (d: string | null) => { const n = diasDesde(d); return n !== null && n <= JANELA_ATIVOS; };
  const lista = useDados(() => rpc<Linha[]>('painel_colaboradores'));
  const [aba, setAba] = useState<'ativos' | 'historico' | 'prontas'>('ativos');
  const prontas = useDados(() => rpc<Pronta[]>('listas_prontas_para_assinatura'));
  const [busca, setBusca] = useState('');
  const [periodo, setPeriodo] = useState('');
  const [dep, setDep] = useState('');
  const [aberto, setAberto] = useState<string | null>(null);
  const [params] = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('colaborador'));
  const assinaturas = useAssinaturas();

  if (sel) return <Documento id={sel} aoVoltar={() => { setSel(null); void assinaturas.recarregar(); void prontas.recarregar(); }} />;

  const situacaoAssinatura = (id: string) => {
    const a = (assinaturas.dados ?? []).filter((x) => x.colaborador_id === id);
    if (a.some((x) => x.status === 'pendente')) return 'Aguardando';
    return a.some((x) => x.status === 'assinado') ? 'Assinado' : '';
  };

  const q = busca.trim().toLowerCase();
  const pessoas = (lista.dados ?? []).filter((c) => c.ativo && (!q || `${c.nome} ${c.cargo ?? ''}`.toLowerCase().includes(q)));
  const ativos = pessoas.filter((c) => recente(c.data_referencia));
  const historico = pessoas.filter((c) => !recente(c.data_referencia)).filter((c) => {
    const n = diasDesde(c.data_referencia);
    return (!dep || c.departamento === dep) && (!periodo || (n !== null && n <= Number(periodo)));
  });
  const linhas = aba === 'ativos' ? ativos : historico;
  const deps = [...new Set((lista.dados ?? []).map((c) => c.departamento).filter(Boolean))].sort() as string[];

  return (
    <Pagina titulo="Lista de Presença" apoio="Selecione um colaborador para ver o documento oficial.">
      {lista.erro && <Mensagem tipo="erro">{lista.erro}</Mensagem>}
      <label className="campo campo-busca lista-busca"><span className="sr">Buscar</span><input type="search" placeholder="Buscar por nome ou cargo" value={busca} onChange={(e) => setBusca(e.target.value)} /></label>
      <div className="chips chips-filtro" role="group" aria-label="Colaboradores">
        <button type="button" className="chip" aria-pressed={aba === 'ativos'} onClick={() => setAba('ativos')}>Ativos<small>{ativos.length}</small></button>
        <button type="button" className="chip" aria-pressed={aba === 'historico'} onClick={() => setAba('historico')}>Histórico<small>{historico.length}</small></button>
        <button type="button" className="chip" aria-pressed={aba === 'prontas'} onClick={() => { setAba('prontas'); void prontas.recarregar(); }}>Prontas para assinar<small>{prontas.dados?.length ?? 0}</small></button>
      </div>
      {aba === 'prontas' && <ProntasParaAssinar dados={prontas.dados} erro={prontas.erro} busca={q} aoVer={setSel} aoEnviar={() => { void prontas.recarregar(); void assinaturas.recarregar(); }} />}
      {aba === 'historico' && (
        <div className="filtros">
          <label className="campo"><span>Período</span><select value={periodo} onChange={(e) => setPeriodo(e.target.value)}><option value="">Todos</option><option value="60">Últimos 60 dias</option><option value="90">Últimos 90 dias</option><option value="180">Últimos 180 dias</option></select></label>
          <label className="campo"><span>Departamento</span><select value={dep} onChange={(e) => setDep(e.target.value)}><option value="">Todos os departamentos</option>{deps.map((d) => <option key={d}>{d}</option>)}</select></label>
        </div>
      )}
      {lista.carregando && !lista.dados && <Carregando />}
      {lista.dados && aba !== 'prontas' && (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead><tr><th aria-label="Detalhes" /><th>Colaborador</th><th>Cargo</th><th>Total</th><th>Realizados</th><th>Pendentes</th><th>Assinatura</th><th>Documento</th></tr></thead>
            <tbody>
              {!linhas.length && <tr><td colSpan={8}>{aba === 'ativos' ? `Nenhum colaborador com admissão ou movimentação nos últimos ${JANELA_ATIVOS} dias.` : 'Nenhum colaborador no histórico.'}</td></tr>}
              {linhas.map((c) => {
                const expandido = aberto === c.id;
                const alternar = () => setAberto(expandido ? null : c.id);
                const dispensado = c.motivo === 'Termo de Dispensa emitido';
                return (
                  <Fragment key={c.id}>
                    <tr>
                      <td className="celula-seta"><button type="button" className="botao-seta" aria-expanded={expandido} aria-label={`${expandido ? 'Fechar' : 'Ver'} treinamentos de ${c.nome}`} onClick={alternar}><span aria-hidden="true" className={expandido ? 'seta seta-aberta' : 'seta'} /></button></td>
                      <td><strong className="celula-nome">{c.nome}</strong></td>
                      <td>{c.cargo}</td>
                      <td>{Number(c.total) - Number(c.dispensados ?? 0)}</td>
                      <td>{c.realizados > 0 && <span className="qtd qtd-feito">{c.realizados}</span>}</td>
                      <td>{dispensado ? <span className="qtd qtd-neutra">Termo emitido</span> : c.pendentes > 0 && <button type="button" className="qtd qtd-pendente" aria-label={`${c.pendentes} pendente(s). Ver quais`} onClick={alternar}>{c.pendentes}</button>}</td>
                      <td>{situacaoAssinatura(c.id)}</td>
                      <td><button className="botao botao-secundario botao-pequeno" type="button" onClick={() => setSel(c.id)}>Ver</button></td>
                    </tr>
                    {expandido && <tr className="linha-detalhe"><td colSpan={8}><Pendencias id={c.id} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Pagina>
  );
}

// Abre sob a linha do colaborador: primeiro o que falta, depois o que já tem turma.
function Pendencias({ id }: { id: string }) {
  const d = useDados(() => rpc<SituacaoColaborador>('situacao_colaborador', { p_colaborador: id }), [id]);
  if (d.erro) return <p className="aviso aviso-erro">{d.erro}</p>;
  if (!d.dados) return <Carregando />;
  const pendentes = d.dados.itens.filter((i) => i.situacao === 'pendente' || i.situacao === 'ausente');
  const comTurma = d.dados.itens.filter((i) => i.situacao === 'agendado' || i.situacao === 'planejado');
  return (
    <div className="pendencias">
      <section>
        <h3>Treinamentos pendentes ({pendentes.length})</h3>
        {!pendentes.length && <p className="apoio">Nenhum treinamento pendente.</p>}
        {!!pendentes.length && <ul>{pendentes.map((i) => <li key={i.treinamento_id}><span>{i.treinamento}</span><small>{i.situacao === 'ausente' ? 'Faltou na última turma' : 'Sem turma'}</small></li>)}</ul>}
      </section>
      {!!comTurma.length && (
        <section>
          <h3>Com turma ({comTurma.length})</h3>
          <ul>{comTurma.map((i) => <li key={i.treinamento_id}><span>{i.treinamento}</span><small>{i.data_turma ? dataBR(i.data_turma) : 'Data a definir'}</small></li>)}</ul>
        </section>
      )}
    </div>
  );
}

function BlocoAssinatura({ s, dispensa, emAberto, docs, aoMudar, aoAvisar, aoErro }: { s: SituacaoColaborador; dispensa: boolean; emAberto: boolean; docs: Assinatura[]; aoMudar: () => void; aoAvisar: (m: string) => void; aoErro: (m: string) => void }) {
  const tipo: DocumentoAssinatura['tipo'] = dispensa ? 'termo_dispensa' : 'lista_presenca';
  const atual = docs.find((x) => x.status === 'pendente' && x.tipo === tipo);
  const assinados = docs.filter((x) => x.status === 'assinado');
  async function enviar() {
    try {
      const r = await rpc<{ tem_email: boolean }>('solicitar_assinatura', { p_colaborador: s.colaborador.id, p_tipo: tipo });
      aoAvisar(r.tem_email ? 'Enviado para assinatura. O aviso por e-mail entrou na fila de envio, e o documento já aparece no Meu Perfil do colaborador.' : 'Enviado para assinatura. Este colaborador não tem e-mail cadastrado: avise que o documento está no Meu Perfil dele.');
      aoMudar();
    } catch (e) { aoErro(textoErro(e)); }
  }
  async function baixar(x: Assinatura) {
    try {
      await baixarDocumentoAssinatura(await rpc<DocumentoAssinatura>('documento_assinatura', { p_id: x.id }));
      await rpc('marcar_documento_baixado', { p_id: x.id });
      aoMudar();
    } catch (e) { aoErro(textoErro(e)); }
  }
  async function cancelar(x: Assinatura) {
    try { await rpc('cancelar_assinatura', { p_id: x.id }); aoMudar(); } catch (e) { aoErro(textoErro(e)); }
  }
  const jaAssinadoIgual = assinados.some((x) => x.tipo === tipo) && !emAberto && dispensa;
  return (
    <section className="doc-pendencias">
      <h2>Assinatura</h2>
      {assinados.map((x) => (
        <div className="pessoa" key={x.id}>
          <span>{nomeDoc[x.tipo]}<small>Assinado em {dataBR(x.assinado_em)}{x.baixado_em ? `, baixado em ${dataBR(x.baixado_em)}` : ''}</small></span>
          <button className="botao botao-pequeno" type="button" onClick={() => void baixar(x)}>Baixar PDF assinado</button>
        </div>
      ))}
      {atual && (
        <div className="pessoa">
          <span>{nomeDoc[tipo]}<small>Aguardando assinatura desde {dataBR(atual.solicitado_em)}</small></span>
          <button className="botao botao-discreto botao-pequeno" type="button" onClick={() => void cancelar(atual)}>Cancelar pedido</button>
        </div>
      )}
      {!atual && !jaAssinadoIgual && (
        <div className="pessoa">
          <span>{nomeDoc[tipo]}<small>{!dispensa && emAberto ? 'A lista vai para assinatura quando todos os treinamentos forem concluídos.' : 'Pronto para enviar ao colaborador.'}</small></span>
          <button className="botao botao-secundario botao-pequeno" type="button" disabled={!dispensa && emAberto} onClick={() => void enviar()}>Enviar para assinatura</button>
        </div>
      )}
    </section>
  );
}

function Documento({ id, aoVoltar }: { id: string; aoVoltar: () => void }) {
  const d = useDados(() => rpc<SituacaoColaborador>('situacao_colaborador', { p_colaborador: id }), [id]);
  const assinaturas = useAssinaturas();
  const ef = useDados(() => rpc<Eficacia | null>('eficacia_do_colaborador', { p_colaborador: id }), [id]);
  const [msg, setMsg] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const s = d.dados;
  const doc = async (f: () => Promise<void>) => { setErro(null); try { await f(); } catch (e) { setErro(textoErro(e)); } };
  const dispensa = s?.decisao?.acao_final === 'dispensa';
  const feitos = (s?.historico ?? []).filter((h) => h.situacao === 'presente');
  const abertos = (s?.itens ?? []).filter((i) => !['realizado', 'dispensado'].includes(i.situacao));
  return (
    <Pagina titulo={s?.colaborador.nome ?? 'Lista de Presença'} apoio="Documento oficial de treinamentos do colaborador.">
      {d.erro && <Mensagem tipo="erro">{d.erro}</Mensagem>}
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <div className="linha-acoes doc-acoes">
        <button className="botao botao-discreto" type="button" onClick={aoVoltar}>Voltar à lista</button>
        {s && !dispensa && <button className="botao" type="button" onClick={() => void doc(() => gerarF109(s, undefined, ef.dados ?? undefined))}>Exportar PDF</button>}
        {s && <button className="botao botao-secundario" type="button" onClick={() => void doc(() => gerarGrade(s))}>Grade de treinamentos</button>}
        {s && dispensa && <button className="botao botao-secundario" type="button" onClick={() => void doc(() => gerarTermoDispensa(s))}>Termo de Dispensa</button>}
      </div>
      {msg && <Mensagem tipo="ok" aoFechar={() => setMsg(null)}>{msg}</Mensagem>}
      {!s && !d.erro && <Carregando />}
      {s && <BlocoAssinatura s={s} dispensa={dispensa} emAberto={abertos.length > 0} docs={(assinaturas.dados ?? []).filter((x) => x.colaborador_id === id)} aoMudar={() => void assinaturas.recarregar()} aoAvisar={setMsg} aoErro={setErro} />}
      {s && abertos.length > 0 && (
        <section className="doc-pendencias">
          <h2>Ainda em aberto</h2>
          {abertos.map((i) => (
            <div className="pessoa" key={i.treinamento_id}>
              <span>{i.treinamento}{i.data_turma && <small>Turma em {dataBR(i.data_turma)}</small>}</span>
              <SeloSituacao situacao={i.situacao} />
            </div>
          ))}
        </section>
      )}
      {s && dispensa && <p className="vazio">Colaborador com dispensa confirmada: não há lista de treinamentos, apenas o Termo de Dispensa.</p>}
      {s && !dispensa && (
        <div className="tabela-rolagem">
          <article className="doc-f109">
            <header className="doc-cabecalho">
              <img src={`${import.meta.env.BASE_URL}logo-emais.png`} alt="Emais" />
              <div><strong>Sistema de Gestão da Qualidade</strong><strong>Lista de Treinamento Onboarding</strong></div>
              <dl><dt>Código</dt><dd>F.109</dd><dt>Revisão</dt><dd>01</dd><dt>Data ver.:</dt><dd>07/2026</dd></dl>
            </header>
            <table className="doc-dados"><tbody>
              <tr><th>Colaborador</th><td colSpan={3}>{s.colaborador.nome}</td></tr>
              <tr><th>Cargo</th><td>{s.colaborador.cargo}</td><th>Data Admissão</th><td>{dataBR(s.colaborador.data_referencia ?? s.colaborador.data_admissao)}</td></tr>
              <tr><th>Setor / Área</th><td colSpan={3}>{s.colaborador.departamento}</td></tr>
            </tbody></table>
            <table className="doc-treinamentos">
              <thead><tr><th>#</th><th>Treinamento</th><th>C.H.</th><th>Data</th><th>Status</th><th>Cód. Assinatura Instrutor</th></tr></thead>
              <tbody>
                {!feitos.length && <tr><td colSpan={6}>Nenhum treinamento registrado</td></tr>}
                {feitos.map((h, i) => <tr key={h.turma_id}><td>{i + 1}</td><td>{h.treinamento}</td><td>{cargaTexto(h.carga_minutos)}</td><td>{dataBR(h.data)}</td><td><strong>Realizado</strong></td><td>{h.codigo}</td></tr>)}
              </tbody>
            </table>
            <p className="doc-total">Carga Horária Total: {cargaTexto(feitos.reduce((a, h) => a + h.carga_minutos, 0))}</p>
            <div className="doc-assinatura">
              <strong>Declaro que participei dos treinamentos acima descritos.</strong>
              <div><span>Nome do Colaborador<b>{s.colaborador.nome}</b></span><span>Assinatura<b>&nbsp;</b></span><span>Data<b>____/____/________</b></span></div>
            </div>
            <div className="doc-assinatura doc-eficacia">
              <strong>Avaliação de Eficácia</strong>
              <small>(Preencher após 90 dias da admissão)</small>
              <table><tbody>
                <tr><th>Data da Avaliação</th><td>{dataBR(ef.dados?.data_avaliacao)}&nbsp;</td></tr><tr><th>Avaliador</th><td>{ef.dados?.avaliador}&nbsp;</td></tr><tr><th>Resultado</th><td>{ef.dados ? nomesResultado[ef.dados.resultado] : ""}&nbsp;</td></tr><tr><th>Observações</th><td className="doc-obs">{ef.dados?.observacoes}&nbsp;</td></tr>
              </tbody></table>
            </div>
          </article>
        </div>
      )}
    </Pagina>
  );
}

// Quem concluiu a grade (ou tem dispensa) e ainda não recebeu o documento. Marca e envia todos de uma vez.
function ProntasParaAssinar({ dados, erro, busca, aoVer, aoEnviar }: { dados: Pronta[] | null; erro: string | null; busca: string; aoVer: (id: string) => void; aoEnviar: () => void }) {
  const [marcados, setMarcados] = useState<string[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const linhas = (dados ?? []).filter((p) => !busca || `${p.nome} ${p.cargo ?? ''}`.toLowerCase().includes(busca));
  const ids = linhas.map((p) => p.colaborador_id);
  const sel = marcados.filter((id) => ids.includes(id));
  const todos = ids.length > 0 && sel.length === ids.length;
  const alternar = (id: string, sim: boolean) => setMarcados(sim ? [...marcados, id] : marcados.filter((x) => x !== id));
  async function enviar() {
    setEnviando(true); setResultado(null);
    try {
      const r = await rpc<{ enviados: number; sem_email: number; falhas: { nome: string; motivo: string }[] }>('enviar_assinaturas', { p_colaboradores: sel });
      const partes = [`${r.enviados} documento${r.enviados === 1 ? '' : 's'} enviado${r.enviados === 1 ? '' : 's'} para assinatura.`];
      if (r.sem_email) partes.push(`${r.sem_email} sem e-mail no cadastro: o documento foi gerado, mas o aviso por e-mail não sai.`);
      if (r.falhas.length) partes.push(`Não enviados: ${r.falhas.map((f) => `${f.nome} (${f.motivo})`).join('; ')}.`);
      setResultado({ tipo: r.falhas.length && !r.enviados ? 'erro' : 'ok', texto: partes.join(' ') });
      setMarcados([]);
      aoEnviar();
    } catch (e) { setResultado({ tipo: 'erro', texto: textoErro(e) }); } finally { setEnviando(false); }
  }
  if (erro) return <Mensagem tipo="erro">{erro}</Mensagem>;
  if (!dados) return <Carregando />;
  return (
    <>
      {resultado && <Mensagem tipo={resultado.tipo} aoFechar={() => setResultado(null)}>{resultado.texto}</Mensagem>}
      <div className="barra-lote">
        <p className="apoio">Treinamentos concluídos e documento ainda não enviado. Entra quem tem admissão ou movimentação a partir da data base em Acessos {'>'} Regras. Marque as pessoas e envie de uma vez.</p>
        <button className="botao" type="button" disabled={!sel.length || enviando} onClick={() => void enviar()}>{enviando ? 'Enviando...' : `Enviar para assinatura (${sel.length})`}</button>
      </div>
      <div className="tabela-rolagem">
        <table className="tabela">
          <thead><tr>
            <th className="celula-marcar"><input type="checkbox" aria-label="Selecionar todos" checked={todos} disabled={!ids.length} onChange={(e) => setMarcados(e.target.checked ? ids : [])} /></th>
            <th>Colaborador</th><th>Cargo</th><th>Departamento</th><th>Documento</th><th>Realizados</th><th>E-mail</th><th>Conferir</th>
          </tr></thead>
          <tbody>
            {!linhas.length && <tr><td colSpan={8}>{busca ? 'Ninguém encontrado com essa busca.' : 'Nenhuma lista pronta para assinatura.'}</td></tr>}
            {linhas.map((p) => (
              <tr key={p.colaborador_id}>
                <td className="celula-marcar"><input type="checkbox" aria-label={`Selecionar ${p.nome}`} checked={sel.includes(p.colaborador_id)} onChange={(e) => alternar(p.colaborador_id, e.target.checked)} /></td>
                <td><strong className="celula-nome">{p.nome}</strong></td>
                <td>{p.cargo}</td>
                <td>{p.departamento}</td>
                <td>{nomeDoc[p.tipo]}</td>
                <td>{p.tipo === 'lista_presenca' && <span className="qtd qtd-feito">{p.realizados}</span>}</td>
                <td>{p.tem_email ? 'Sim' : <span className="qtd qtd-neutra">Sem e-mail</span>}</td>
                <td><button className="botao botao-secundario botao-pequeno" type="button" onClick={() => aoVer(p.colaborador_id)}>Ver</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
