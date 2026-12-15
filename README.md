# RICHA — Arcade 16-Bit Fighting Game

Jogo de luta 2D estilo arcade 16-bit construído em **HTML5 Canvas + TypeScript + Vite**, com sprites geradas no **Nano Banana 3**, áudio retrô via Web Audio API e controles otimizados para **PC e Celular** (analógico virtual à esquerda + botões com ícones de soco/chute à direita).

## Personagens
- **KENJI** (*Punho do Dragão*) — Carateca equilibrado • Especial: **Hadou Wave** (`↓ ↘ → + Ataque`)
- **KURO** (*Lâmina Trovão*) — Cyber-Ninja veloz • Especial: **Raikiri Dash** (`↓ ↘ → + Ataque`)
- **LULA** (*Faixa Presidencial*) — Lutador com faixa presidencial • Especial: **IMPOSTO!** (`↓ ↘ → + Ataque`)

## Modos de Jogo
- **1P vs CPU** (IA reativa)
- **2P Local** (mesmo teclado)
- **Modo Treino** (histórico de inputs, recarga automática e visualização de hitboxes com tecla `H`)

## Controles
- **Celular / Touch**: Analógico virtual à esquerda para mover/pular/agachar/defender + botões de Soco Fraco, Soco Forte, Chute Fraco, Chute Forte e Especial (`ESP`) à direita. No PC, clique no ícone `🎮` no canto superior direito para testar os controles touch.
- **Teclado P1**: `W A S D` + `U` (Soco Fraco), `I` (Soco Forte), `J` (Chute Fraco), `K` (Chute Forte)
- **Teclado P2**: `Setas` + `Numpad 4/5/1/2` (ou `N/M/,/.`)
- **Defesa**: Segurar para trás (longe do oponente)
- **Golpe Especial (100% barra)**: `↓ ↘ → + qualquer ataque` (ou botão `ESP` no celular)

## Como rodar localmente
```bash
npm install
npm run dev
```

## Build de produção
```bash
npm run build
```
