import type { OpenBotAvatarDef } from "../../../vendor/avatarEngines.mjs";

export interface EvieOriginalShapeSpec {
  readonly id: string;
  readonly label: string;
  readonly def: OpenBotAvatarDef;
}

/**
 * Evie's own original 100×100 silhouette collection rendered by the 3D fluffy-fur,
 * refractive-glass, and flat-layer avatar engines.
 */
export const EVIE_ORIGINAL_SHAPES: ReadonlyArray<EvieOriginalShapeSpec> = [
  {
    id: "puppy",
    label: "垂耳小狗",
    def: {
      version: 1,
      id: "puppy",
      name: "Puppy",
      body: {
        // Round puppy head + soft long floppy ears hugging both cheeks + plump seated body.
        path: [
          "M50 22C68 22 80 32 80 49C80 65 68 74 50 74C32 74 20 65 20 49C20 32 32 22 50 22Z",
          "M24 31C14 33 10 46 11 60C12 69 17 74 22 72C26 70 28 60 27 46C27 38 26 33 24 31Z",
          "M76 31C86 33 90 46 89 60C88 69 83 74 78 72C74 70 72 60 73 46C73 38 74 33 76 31Z",
          "M34 65L66 65C73 65 76 73 75 81C74 86 69 88 62 88L38 88C31 88 26 86 25 81C24 73 27 65 34 65Z",
        ].join(""),
      },
      eyes: { x: 50, y: 47, spacing: 17, scale: 1.15 },
    },
  },
  {
    id: "shiba",
    label: "柴犬",
    def: {
      version: 1,
      id: "shiba",
      name: "Shiba",
      body: {
        // Plush wide Shiba cheeks + crisp outward-tilted triangular ears + curled donut tail.
        path: [
          "M50 26C69 26 83 37 83 53C83 67 69 75 50 75C31 75 17 67 17 53C17 37 31 26 50 26Z",
          "M22 40C19 29 19 18 22 13C24 10 29 11 33 16C37 21 41 26 43 32L31 43Z",
          "M78 40C81 29 81 18 78 13C76 10 71 11 67 16C63 21 59 26 57 32L69 43Z",
          "M34 66L66 66C73 66 76 74 75 82C74 87 69 89 62 89L38 89C31 89 26 87 25 82C24 74 27 66 34 66Z",
          "M71 70C79 68 85 62 88 67C91 72 86 81 74 82Z",
        ].join(""),
      },
      eyes: { x: 50, y: 50, spacing: 18, scale: 1.12 },
    },
  },
  {
    id: "duck",
    label: "Evie 小鸭",
    def: {
      version: 1,
      id: "duck",
      name: "Evie Duck",
      body: {
        // Evie's own duck mascot: round head + crown tuft + friendly bill + plump floating body.
        path: [
          "M48 22C63 22 73 31 73 45C73 57 63 65 48 65C33 65 23 57 23 45C23 31 33 22 48 22Z",
          "M45 24C43 17 45 12 49 12C53 12 55 17 54 24Z",
          "M68 41C78 40 87 43 87 48C87 53 78 55 68 53Z",
          "M22 57C29 54 62 54 72 60C80 65 82 75 76 82C70 88 58 89 45 89C30 89 19 84 16 74C13 65 13 55 18 54C21 53 22 56 22 57Z",
        ].join(""),
      },
      eyes: { x: 46, y: 42, spacing: 15, scale: 1.12 },
    },
  },
  {
    id: "panda",
    label: "小熊猫",
    def: {
      version: 1,
      id: "panda",
      name: "Panda",
      body: {
        // Wide chubby panda head + twin round ears + plump bear belly.
        path: [
          "M26 15C33 15 38 20 38 27C38 34 33 39 26 39C19 39 14 34 14 27C14 20 19 15 26 15Z",
          "M74 15C81 15 86 20 86 27C86 34 81 39 74 39C67 39 62 34 62 27C62 20 67 15 74 15Z",
          "M50 25C70 25 84 36 84 53C84 68 70 76 50 76C30 76 16 68 16 53C16 36 30 25 50 25Z",
          "M32 66L68 66C76 66 79 75 77 83C75 88 70 89 62 89L38 89C30 89 25 88 23 83C21 75 24 66 32 66Z",
        ].join(""),
      },
      eyes: { x: 50, y: 50, spacing: 19, scale: 1.18 },
    },
  },
  {
    id: "fox",
    label: "小狐狸",
    def: {
      version: 1,
      id: "fox",
      name: "Fox",
      body: {
        // Tall alert fox ears + sculpted cheek tufts + sweeping fluffy tail.
        path: [
          "M24 44C19 31 17 17 20 11C22 8 27 9 32 15C38 21 43 28 46 36L32 48Z",
          "M76 44C81 31 83 17 80 11C78 8 73 9 68 15C62 21 57 28 54 36L68 48Z",
          "M50 30C68 30 85 40 85 52C85 60 76 64 68 68C61 72 56 75 50 75C44 75 39 72 32 68C24 64 15 60 15 52C15 40 32 30 50 30Z",
          "M35 66L65 66C72 66 74 75 73 83C72 87 67 89 61 89L39 89C33 89 28 87 27 83C26 75 28 66 35 66Z",
          "M67 74C77 74 85 68 87 58C88 54 91 55 91 61C91 74 82 85 68 85Z",
        ].join(""),
      },
      eyes: { x: 50, y: 51, spacing: 18, scale: 1.1 },
    },
  },
  {
    id: "owl",
    label: "猫头鹰",
    def: {
      version: 1,
      id: "owl",
      name: "Owl",
      body: {
        // Wise feathered ear tufts + plump oval body + folded wing curves.
        path: [
          "M50 22C70 22 82 36 82 56C82 76 70 88 50 88C30 88 18 76 18 56C18 36 30 22 50 22Z",
          "M24 35C20 26 19 16 22 13C25 11 32 16 39 25Z",
          "M76 35C80 26 81 16 78 13C75 11 68 16 61 25Z",
          "M22 46C13 51 11 65 16 75C19 80 24 79 25 72Z",
          "M78 46C87 51 89 65 84 75C81 80 76 79 75 72Z",
        ].join(""),
      },
      eyes: { x: 50, y: 45, spacing: 19, scale: 1.24 },
    },
  },
  {
    id: "whale",
    label: "小鲸鱼",
    def: {
      version: 1,
      id: "whale",
      name: "Whale",
      body: {
        // Plump whale silhouette + joyful forked tail fin + playful twin droplet spout.
        path: [
          "M44 34C64 34 77 45 77 61C77 76 63 85 43 85C22 85 11 75 11 61C11 45 24 34 44 34Z",
          "M68 60C76 58 80 50 82 42C84 37 89 39 89 45C89 52 85 57 81 60C87 60 92 63 91 68C90 73 82 74 71 71Z",
          "M40 31C38 22 33 17 30 19C27 21 31 28 38 33Z",
          "M47 31C49 21 55 15 58 18C61 21 56 28 49 33Z",
        ].join(""),
      },
      eyes: { x: 40, y: 59, spacing: 17, scale: 1.12 },
    },
  },
  {
    id: "octopus",
    label: "小章鱼",
    def: {
      version: 1,
      id: "octopus",
      name: "Octopus",
      body: {
        // Big expressive dome head + 4 soft curling tentacles across the bottom.
        path: [
          "M50 16C70 16 82 29 82 46C82 59 71 67 50 67C29 67 18 59 18 46C18 29 30 16 50 16Z",
          "M25 57C18 65 13 73 14 80C15 86 22 87 26 82C29 77 32 69 34 62Z",
          "M38 62C36 72 35 80 38 86C40 90 46 89 47 83C48 77 48 69 48 63Z",
          "M52 63C52 69 52 77 53 83C54 89 60 90 62 86C65 80 64 72 62 62Z",
          "M66 62C68 69 71 77 74 82C78 87 85 86 86 80C87 73 82 65 75 57Z",
        ].join(""),
      },
      eyes: { x: 50, y: 44, spacing: 18, scale: 1.18 },
    },
  },
  {
    id: "penguin",
    label: "小企鹅",
    def: {
      version: 1,
      id: "penguin",
      name: "Penguin",
      body: {
        // Plump pebble penguin body + outstretched flippers.
        path: [
          "M50 17C66 17 76 31 76 54C76 76 66 88 50 88C34 88 24 76 24 54C24 31 34 17 50 17Z",
          "M28 45C17 48 11 58 13 66C15 72 22 72 28 65Z",
          "M72 45C83 48 89 58 87 66C85 72 78 72 72 65Z",
        ].join(""),
      },
      eyes: { x: 50, y: 41, spacing: 16, scale: 1.15 },
    },
  },
  {
    id: "dino",
    label: "小恐龙",
    def: {
      version: 1,
      id: "dino",
      name: "Dino",
      body: {
        // Chubby baby dino + 3 rounded dorsal spikes + playful stubby tail.
        path: [
          "M54 22C71 22 83 33 83 51C83 71 71 87 50 87C31 87 22 75 22 57C22 37 36 22 54 22Z",
          "M34 29C27 21 20 23 21 31C22 36 27 38 33 38Z",
          "M26 44C17 40 13 46 17 53C20 57 25 58 29 56Z",
          "M25 64C15 65 10 73 14 80C18 86 28 86 35 81Z",
        ].join(""),
      },
      eyes: { x: 56, y: 49, spacing: 16, scale: 1.15 },
    },
  },
  {
    id: "jade-seal",
    label: "翡翠玉玺",
    def: {
      version: 1,
      id: "jade-seal",
      name: "Jade Seal",
      body: {
        // Beveled imperial seal pedestal topped by a sculpted rounded finial knob.
        path: [
          "M26 39L74 39C80 39 84 43 84 49L84 78C84 84 80 88 74 88L26 88C20 88 16 84 16 78L16 49C16 43 20 39 26 39Z",
          "M34 42C34 25 40 15 50 15C60 15 66 25 66 42Z",
        ].join(""),
      },
      eyes: { x: 50, y: 63, spacing: 18, scale: 1.15 },
    },
  },
  {
    id: "official-hat",
    label: "明朝官帽",
    def: {
      version: 1,
      id: "official-hat",
      name: "Official Hat",
      body: {
        // Minimalist Ming-dynasty Wusha official cap with sleek symmetric horizontal wings.
        path: [
          "M35 19L65 19C70 19 73 23 73 29L73 45L27 45L27 29C27 23 30 19 35 19Z",
          "M25 40L75 40C79 40 81 44 81 49L81 74C81 82 71 87 50 87C29 87 19 82 19 74L19 49C19 44 21 40 25 40Z",
          "M13 45L26 45L26 55L13 55C10 55 8.5 52.8 8.5 50C8.5 47.2 10 45 13 45Z",
          "M74 45L87 45C90 45 91.5 47.2 91.5 50C91.5 52.8 90 55 87 55L74 55Z",
        ].join(""),
      },
      eyes: { x: 50, y: 65, spacing: 17, scale: 1.15 },
    },
  },
];
