# Posty's pictures

Posty is the face of everything the AI does in Posterix. One picture per pose, transparent, trimmed to Posty's edges, at most 384 px on the long side and about 30 KB. When you replace one, raise `CACHE_NAME` in `sw.js`.

| File | Where it shows |
| --- | --- |
| `face.webp` | Close-up of the wave, for small sizes: the Ask Posty button, chat bubbles, "Written by Posty" |
| `wave.webp` | Top of the Ask Posty chat, the sign-in screen, and when Posty greets someone in setup |
| `peek.webp` | Over the "people ready for you" card. No card in the picture: it ends in a straight edge with the paws hanging just below |
| `thinking.webp` | While Posty is answering or writing |
| `cheer.webp` | When someone replies or a client says yes |
| `sleeping.webp` | Empty screens |
| `phone.webp` | While waiting for a reply, and when a client asks for a change |
| `thumbs.webp` | When something is done |
| `megaphone.webp` | While a post is ready to go out |

## How Posty moves

`rig.js` bends these stills live, so there is no video to download. It moves the arms, trunk, ears, eyes, eyelids, brows and mouth, and each pose has its own acting in `act()`. Add `is-live` to a `.posty` and it starts by itself. With "reduce motion" on, or without WebGL 2, the still picture stays.

`parts/<pose>.webp` holds what had to be cut out of a pose: the arm, what is behind the arm, and closed eyelids. The positions in `ART` and `BEND` in `rig.js` were measured on these exact pictures, so **a new picture for a pose needs its parts cut and measured again**. `sleeping` has no parts.

Add `is-once` as well and Posty acts once, then only blinks and looks around. Setup uses it so a wave does not repeat beside someone who is reading.

## Poses still to be drawn

`pointing`, `writing`, `reading` and `concerned` are already asked for by name. Until their pictures exist, `POSTY_STANDINS` in `posterix.html` picks another pose. When one arrives: add the picture and its parts here, add the name to `POSTY_POSES`, and take its line out of `POSTY_STANDINS`.
