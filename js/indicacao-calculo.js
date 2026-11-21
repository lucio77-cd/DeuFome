// Deu Fome — conta do desconto por pontos de indicação (só para MOSTRAR na tela; o servidor calcula de novo).
// 1 ponto = 1 centavo, limitado pelo saldo e pelo percentual máximo dos produtos (cupom já descontado).
// ATENÇÃO: mesma conta de descontoDePontos() em api/_indicacao.js. Se mudar uma, mude a outra.
export function descontoDePontos({ subtotalCentavos, descontoCupomCentavos, saldo, percentualMaximo }) {
  const base = Math.max(0, subtotalCentavos - descontoCupomCentavos);
  const teto = Math.floor((base * percentualMaximo) / 100);
  return Math.max(0, Math.min(Math.floor(saldo) || 0, teto));
}
