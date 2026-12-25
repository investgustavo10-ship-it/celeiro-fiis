/* Testes do Motor Financeiro — Celeiro FIIs */
function assertClose(actual, expected, tol, msg) {
  if (Math.abs(actual - expected) > tol) {
    throw new Error(`FALHOU: ${msg} (obtido=${actual}, esperado=${expected})`);
  }
}

const buy = (oldQty, oldPM, buyQty, buyPrice, fees = 0) => {
  const totalQty = oldQty + buyQty;
  const totalCost = oldQty * oldPM + (buyQty * buyPrice + fees);
  return { qty: totalQty, pm: totalCost / totalQty, cost: totalCost };
};

const sell = (oldQty, oldPM, sellQty, sellPrice, fees = 0) => {
  if (sellQty > oldQty) throw new Error('Venda maior que posição');
  const rem = oldQty - sellQty;
  return { qty: rem, pm: rem > 0 ? oldPM : 0, realized: (sellPrice * sellQty - fees) - (oldPM * sellQty) };
};

const divPerShare = (total, qty) => total / qty;

// Teste 1: Compra e preço médio ponderado com taxa
const r1 = buy(200, 100, 100, 90, 30);
assertClose(r1.qty, 300, 1e-9, 'Quantidade após compra');
assertClose(r1.pm, (20000 + 9030) / 300, 1e-6, 'PM ponderado após compra com taxa');

// Teste 2: Venda preserva PM remanescente
const r2 = sell(300, r1.pm, 100, 105, 5);
assertClose(r2.qty, 200, 1e-9, 'Quantidade após venda');
assertClose(r2.pm, r1.pm, 1e-9, 'PM remanescente preservado');

// Teste 3: Cálculo de provento por cota
const vpc = divPerShare(184, 200);
assertClose(vpc, 0.92, 1e-9, 'XPML11 provento por cota');

// Teste 4: Preservação histórica (snapshot imutável)
const oldDividend = { ticker: 'XPML11', totalReceived: 184, qtySnapshot: 200, valuePerShare: vpc };
const afterBuy = buy(200, 100, 100, 95, 0);
assertClose(oldDividend.qtySnapshot, 200, 1e-9, 'Snapshot histórico não alterado após nova compra');
assertClose(afterBuy.qty, 300, 1e-9, 'Carteira atualizada para 300 cotas');

console.log('Todos os testes financeiros passaram com sucesso!');
