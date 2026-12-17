# Guia Oficial — Como Adicionar Novos Lutadores no RICHA

Para garantir que **todo novo personagem** tenha 100% das mecânicas do jogo (ataques em pé, agachado, pulando, defesa alta/baixa, rasteira e especial), siga este contrato obrigatório.

## 1. Contrato de Código (TypeScript Estrito)
1. Adicione o ID do novo lutador em `FighterId` no arquivo `src/types.ts`.
2. Cadastre o lutador em `FIGHTERS` no arquivo `src/data/fighters.ts` usando obrigatoriamente `buildStandardMoveSet({ ... })` — o TypeScript garante que os **13 golpes obrigatórios** existam:
   - **Em pé**: `light_punch`, `heavy_punch`, `light_kick`, `heavy_kick`, `special`
   - **Agachado**: `crouch_lp`, `crouch_hp`, `crouch_lk` (*low*), `crouch_hk` (*low sweep / knockdown*)
   - **Pulando**: `jump_lp`, `jump_hp`, `jump_lk`, `jump_hk` (*overhead* com *landing cancel*)
3. Adicione o ID na lista `roster` em `src/main.ts` e `src/engine/renderer.ts` e no loop de carregamento de `src/engine/assets.ts`.

## 2. Contrato de Sprites (25 Poses Obrigatórias no Nano Banana 3)
Todo lutador deve gerar **1 imagem de referência (1:1)** e **5 folhas** no Nano Banana 3, sempre com fundo **magenta sólido `#FF00FF`**, olhando estritamente para a **DIREITA**, sem bordas, sem sombras e sem texto:

### Folha 1 — Ciclo Completo de Caminhada (3×2 — 6 frames sincronizados)
1. `walk_1` (Contato Dir — pé direito à frente no chão, esquerdo atrás)
2. `walk_2` (Apoio Dir — peso no pé direito, calcanhar esquerdo levantando)
3. `walk_3` (Passagem A — sobre a perna direita, joelho esquerdo passando)
4. `walk_4` (Contato Esq — pé esquerdo à frente no chão, direito atrás)
5. `walk_5` (Apoio Esq — peso no pé esquerdo, calcanhar direito levantando)
6. `walk_6` (Passagem B — sobre a perna esquerda, joelho direito passando)

### Folha 2 — Base, Pulo e Agachar (2×2 ou 3×2)
- `idle_1`, `idle_2`, `jump`, `crouch`

### Folha 2 — Defesa, Reações e Golpes em Pé (3×2)
1. `guard` (defesa em pé)
2. `hit` (tomando dano)
3. `ko` (caído no chão derrotado)
4. `light_punch` (soco fraco rápido)
5. `heavy_punch` (soco forte com avanço)
6. `light_kick` (chute fraco rápido)

### Folha 3 — Agachado e Pulando (3×2)
1. `crouch_guard` (defesa agachado)
2. `crouch_punch` (soco agachado)
3. `crouch_kick` (rasteira / chute baixo)
4. `jump_punch` (soco pulando)
5. `jump_kick` (voadora / chute pulando)
6. `knockdown` (caindo de rasteira — opcional, faz fallback para `ko`)

### Folha 4 — Chute Forte, Especial e Vitória (2×2)
1. `heavy_kick` (chute alto forte)
2. `special_1` (carregando golpe especial)
3. `special_2` (disparando golpe especial)
4. `victory` (pose de vitória)

## 3. Recorte e Validação Automática
Após recortar as folhas em `public/assets/sprites/<id>/` e atualizar `public/assets/sprites/manifest.json`, rode:

```bash
npm run validate-fighters
npm run build
```

O build **bloqueia automaticamente** se qualquer lutador estiver faltando alguma das 21 poses obrigatórias ou algum arquivo `.png`.
