# Hexaume — version multijoueur

Ce dossier contient tout ce qu'il faut pour mettre Hexaume en ligne et y jouer à plusieurs.

- `server.js` : le serveur (Node.js, aucune dépendance à installer)
- `engine.js` : le moteur du jeu, partagé entre le serveur et les joueurs
- `public/index.html` : le jeu lui-même
- `package.json` : indique à l'hébergeur comment lancer le serveur

## Mettre le jeu en ligne gratuitement (Render)

1. **Créer un compte GitHub** sur https://github.com (gratuit).
2. **Créer un dépôt** : bouton « New repository », nom `hexaume`, puis « Create repository ».
3. **Envoyer les fichiers** : sur la page du dépôt, « uploading an existing file », glisser le contenu de ce dossier
   (`server.js`, `engine.js`, `package.json`, `README.md` et le dossier `public`), puis « Commit changes ».
4. **Créer un compte Render** sur https://render.com, en se connectant avec GitHub.
5. **New → Web Service**, choisir le dépôt `hexaume`, puis régler :
   - Runtime : **Node**
   - Build Command : laisser vide (ou `npm install`)
   - Start Command : `npm start`
   - Instance Type : **Free**
6. **Create Web Service**. Après 1 à 2 minutes, Render donne une adresse du type
   `https://hexaume-xxxx.onrender.com` : c'est l'adresse du jeu, à envoyer à vos amis.

Bon à savoir : l'offre gratuite de Render met le serveur en veille après 15 minutes sans joueur.
La première ouverture suivante prend alors environ une minute, puis tout est normal.

## Jouer à plusieurs

Sur l'écran d'accueil, sous « Jouer » :

- **Créer un salon** : vous obtenez un code à 4 lettres. Vos amis le tapent dans « Rejoindre ».
  L'hôte choisit de compléter ou non avec des bots, puis « Lancer la partie ».
- **Partie rapide** : rejoint une partie publique, qui démarre seule après 20 secondes ; les places libres sont prises par des bots.
- **Rejoindre** : tapez le code d'un salon.

Chacun choisit son QG puis appuie sur « Prêt ». Un joueur qui quitte la partie est remplacé par un bot.

## Tester chez soi, sur le même wifi

Avec Node.js installé (https://nodejs.org) : dans ce dossier, lancer `node server.js`, puis ouvrir
`http://localhost:3000` sur l'ordinateur. Les téléphones du même wifi peuvent rejoindre via
`http://ADRESSE-IP-DE-L-ORDINATEUR:3000`.

## Mettre à jour le jeu

Remplacer `public/index.html` et `engine.js` dans le dépôt GitHub par les nouvelles versions :
Render redéploie automatiquement. Les deux fichiers doivent venir de la même version du jeu.
