# Austria States Quiz Duel

A realtime 1v1 quiz game about Austrian states.

## Features
- Create a lobby with your name.
- Share a game link (`?game=ID`) so another player can join.
- Two players race to answer multiple-choice questions.
- First correct answer wins the state for that round.
- Each player has a unique color on the map.
- Game ends when all 9 states are assigned.

## AI Questions
The server can generate questions with OpenAI if `OPENAI_API_KEY` is set.
If not set, it uses a local fallback generator.

## Run
1. Install dependencies:
   - `npm install`
2. Optional: copy `.env.example` to `.env` and set `OPENAI_API_KEY`.
3. Start:
   - `npm start`
4. Open:
   - `http://localhost:3000`
