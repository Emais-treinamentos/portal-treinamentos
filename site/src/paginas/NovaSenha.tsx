import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase, mensagemDeErro } from '../lib/supabase';
import { useSessao } from '../lib/sessao';
import { Moldura } from '../componentes/Moldura';
import { Carregando } from '../componentes/Carregando';

// Mesma regra configurada no Supabase (Authentication > Email): 10 caracteres, com letras e números.
const TAMANHO_MINIMO = 10;
const temLetra = (s: string) => /[A-Za-zÀ-ÿ]/.test(s);
const temNumero = (s: string) => /[0-9]/.test(s);

export function NovaSenha() {
  const { situacao, sessao, concluirRecuperacao } = useSessao();
  const navegar = useNavigate();
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  if (situacao === 'carregando' && !sessao) return <Carregando />;

  if (!sessao) {
    return (
      <Moldura>
        <div className="formulario">
          <h1>Acesso vencido</h1>
          <p className="apoio">
            O código ou o link para criar a senha já foi usado ou passou do prazo. Peça um novo código.
          </p>
          <Link className="botao" to="/esqueci-senha">Pedir novo código</Link>
        </div>
      </Moldura>
    );
  }

  const curta = senha.length > 0 && senha.length < TAMANHO_MINIMO;
  const semMistura = senha.length > 0 && !(temLetra(senha) && temNumero(senha));
  const valida = senha.length >= TAMANHO_MINIMO && temLetra(senha) && temNumero(senha);
  const diferente = confirmacao.length > 0 && confirmacao !== senha;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!valida || senha !== confirmacao) return;
    setErro(null);
    setSalvando(true);
    const { error } = await supabase.auth.updateUser({ password: senha });
    setSalvando(false);
    if (error) {
      setErro(mensagemDeErro(error));
      return;
    }
    concluirRecuperacao();
    navegar('/', { replace: true });
  }

  return (
    <Moldura>
      <form className="formulario" onSubmit={salvar} noValidate>
        <h1>Crie sua senha</h1>
        <p className="apoio">Acesso de {sessao.user.email}. Use pelo menos {TAMANHO_MINIMO} caracteres, com letras e números.</p>

        <label className="campo">
          <span>Nova senha</span>
          <input
            type="password"
            autoComplete="new-password"
            value={senha}
            aria-invalid={curta || semMistura}
            onChange={(e) => setSenha(e.target.value)}
          />
          {curta && <small className="campo-erro">Faltam {TAMANHO_MINIMO - senha.length} caracteres.</small>}
          {!curta && semMistura && <small className="campo-erro">Use letras e números juntos.</small>}
        </label>

        <label className="campo">
          <span>Repita a senha</span>
          <input
            type="password"
            autoComplete="new-password"
            value={confirmacao}
            aria-invalid={diferente}
            onChange={(e) => setConfirmacao(e.target.value)}
          />
          {diferente && <small className="campo-erro">As duas senhas não estão iguais.</small>}
        </label>

        {erro && <p className="aviso aviso-erro" role="alert">{erro}</p>}

        <button
          className="botao"
          type="submit"
          disabled={salvando || !valida || senha !== confirmacao}
        >
          {salvando ? 'Salvando' : 'Salvar senha'}
        </button>
      </form>
    </Moldura>
  );
}
