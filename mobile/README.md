# ThruThePages for iPhone

The web app packaged with [Capacitor](https://capacitorjs.com). It talks to the live server at
www.thruthepages.com. `native.js` holds everything that only happens inside the app.

The web files are copied into the app when it's built, so after changing them run:

```
npm install
npm run sync
npm run open
```

Then press Run in Xcode. Server changes only need the usual deploy.

To test against a server on this Mac: `API_BASE=http://localhost:3000 npm run sync`.
Run `npm run sync` again before sending a build to Apple.
