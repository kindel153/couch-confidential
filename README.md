# Couch Confidential (working title)

A party trivia game for game night. The TV shows the game, and everyone plays on their own phone by scanning a QR code. Half the questions are about the people on the couch.

## How a game goes (about 20 minutes, 3 to 8 players)

1. **Join.** The TV shows a QR code and a 4-letter room code. Players pick a nickname and a color. The first person to join is the host.
2. **About Me quiz.** Each phone privately asks its player 5 quick questions about themselves.
3. **Round 1: Warm Up.** Mostly trivia, with one question about a player.
4. **Round 2: Getting Personal.** Half trivia, half about the players.
5. **Round 3: Full Exposure.** Almost all about the players. Points are doubled.
6. **Finale: Who Said It?** The TV shows About Me answers. Guess who wrote each one.
7. **Results.** Winner, plus awards like Best Kept Secret.

### The mini activities

| Activity | What you do | Points |
|---|---|---|
| Pick It | Tap 1 of 4 answers | 100, plus up to 50 for speed |
| Closest Number | Type a number | 150 for closest, 75 for second |
| Rank Your Friends | Tap players from most to least likely | 50 per spot that matches the group |
| Put It in Order | Tap 4 items in order | 50 per item in the right spot |
| Lightning True or False | 5 quick statements, 8 seconds each (a heads-up screen comes first) | 40 per right answer |
| Who Said It? (finale) | Pick who wrote the answer | 200 if right; the writer gets 100 per player fooled |

**Mystery bonus:** when a question is about you, you sit it out, and you earn 30 points for each player who gets it wrong.

## Try it

### Testing alone: the simulator

Open **/sim**. It shows the TV and two pretend phones side by side, plus a bot. You control every phone yourself. Use "Add a phone" or "Add a bot" for more players, and turn on **Quick test mode** on the TV to shorten the in-between screens (answer timers stay the same).

### On your own computer

1. Install **Node.js** (free) from https://nodejs.org. Pick the "LTS" button.
2. Download this code (green **Code** button on GitHub, then **Download ZIP**) and unzip it.
3. Open a terminal in that folder (Mac: Terminal, type `cd `, drag the folder in, press Enter. Windows: click the folder's address bar, type `cmd`, press Enter).
4. Type `node server.js` and press Enter. Leave the window open.
5. On the computer connected to the TV, open **http://localhost:3000/tv**. Phones on the same Wi-Fi scan the QR code.

## Changing the game

- **Questions:** all text is in `content.js`. Copy a line and change it to add more.
- **Activities:** each activity's rules are in `activities.js`. Its TV screen is in `public/tv.js` and its phone screen in `public/phone.js`.
- **Round order:** see `buildPlan` in `game.js`.
- **Tests:** `npm test` plays full games with bots to check nothing breaks.

## Putting it online

It runs anywhere that runs Node.js. Set `PORT` if the host needs it. Set `PUBLIC_URL` (for example `https://your-game.example.com`) if the QR code shows the wrong address.
