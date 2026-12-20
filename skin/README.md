# The player's skin

The pictures and sounds the player draws and plays: the part of OurTaikoPlay's default skin
(<https://code.ourtaiko.org/OurTaiko/OTPlayNijiiroSkin>) that `src/engine/skin-files.ts` lists,
copied as it is there, with Unity's `.meta` beside the three sprite sheets (the sprites'
rectangles are read from them). `Clips/` holds the game's clips the player plays (the endings and
the score rank's badge, from the game's `Generated/Clips/*.anim`), baked into the frames
`src/engine/clip.ts` reads; the pictures those clips show come along, deflated again (the game
keeps them uncompressed; no pixel changes). `SOURCE` is the commit of the skin they were copied
from, and of the game the clips are from.

Nothing here is edited by hand: `pnpm sync:skin` copies the files again from the game's checkout
and takes away what the list no longer names. The folder is sent with the package; a page that
uses the player serves it and gives the player its address (`assets`, with this folder as
`skin/` under it).

These files are the skin's, not this repository's code: who made them and on what terms is for
the skin's repository to say.
