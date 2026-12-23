import type { ModelProfile } from "./types";

/**
 * Reusable synthetic model profiles. These are synthetic descriptions and generated
 * reference images, not real people. Each built-in profile has a reference image in
 * public/models that is sent with generation requests to keep the look consistent.
 */
const MODEL_PROFILES: Omit<ModelProfile, "referenceImage">[] = [
  {
    id: "m-in-01",
    name: "Aanya",
    group: "Indian Female",
    description: "Warm medium-brown skin, long dark wavy hair, classic saree look.",
    skinTone: "Warm medium brown",
    hair: "Long dark brown waves, centre part",
    body: "5 ft 7 in, slim, graceful posture",
    prompt:
      "an adult Indian female model with warm medium-brown skin, long dark brown wavy hair in a centre part, a slim graceful 5 ft 7 in figure, natural bridal-style makeup, gold stud earrings and a simple matching blouse",
  },
  {
    id: "m-in-02",
    name: "Meera",
    group: "Indian Female",
    description: "Deep-golden skin, sleek low bun, minimal makeup.",
    skinTone: "Golden brown",
    hair: "Sleek low bun",
    body: "5 ft 5 in, petite",
    prompt:
      "an adult Indian female model with golden-brown skin, hair in a sleek low bun with a small jasmine gajra, a petite 5 ft 5 in figure, minimal natural makeup and small gold jhumka earrings",
  },
  {
    id: "m-in-03",
    name: "Ishita",
    group: "Indian Female",
    description: "Fair cool-toned skin, long straight hair, editorial calm.",
    skinTone: "Fair cool tone",
    hair: "Long straight black hair",
    body: "5 ft 8 in, tall and slender",
    prompt:
      "an adult Indian female model with fair cool-toned skin, long straight black hair, a tall slender 5 ft 8 in figure, clean editorial makeup, a thin gold necklace and a simple blouse",
  },
  {
    id: "m-in-04",
    name: "Kavya",
    group: "Indian Female",
    description: "Rich deep-brown skin, curly halo, confident presence.",
    skinTone: "Rich deep brown",
    hair: "Natural curly halo",
    body: "5 ft 6 in, curvy",
    prompt:
      "an adult Indian female model with rich deep-brown skin, natural curly hair in a soft halo, a curvy 5 ft 6 in figure, glowing minimal makeup, statement gold earrings and a fitted blouse",
  },
  {
    id: "m-in-05",
    name: "Tara",
    group: "Indian Female",
    description: "Wheatish skin, short bob, modern boutique styling.",
    skinTone: "Wheatish",
    hair: "Short structured bob",
    body: "5 ft 7 in, athletic",
    prompt:
      "an adult Indian female model with wheatish skin, a short structured black bob, an athletic 5 ft 7 in figure, modern minimal makeup and a sleeveless blouse with small stud earrings",
  },
  {
    id: "m-in-06",
    name: "Nandini",
    group: "Indian Female",
    description: "Medium-brown skin, traditional braid, classic campaign look.",
    skinTone: "Medium brown",
    hair: "Long braid with a flower",
    body: "5 ft 6 in, medium build",
    prompt:
      "an adult Indian female model with medium-brown skin, long hair in a traditional braid with a white flower, a medium 5 ft 6 in figure, classic makeup and temple jewellery",
  },
  {
    id: "m-in-07",
    name: "Riya",
    group: "Indian Female",
    description: "Light-olive skin, loose waves, youthful catalog style.",
    skinTone: "Light olive",
    hair: "Loose shoulder-length waves",
    body: "5 ft 4 in, petite",
    prompt:
      "an adult Indian female model with light-olive skin, loose shoulder-length dark waves, a petite 5 ft 4 in figure, fresh natural makeup and delicate gold earrings",
  },
  {
    id: "m-in-08",
    name: "Devika",
    group: "Indian Female",
    description: "Dusky skin, elegant updo, luxury editorial.",
    skinTone: "Dusky warm",
    hair: "Sculpted updo",
    body: "5 ft 9 in, tall",
    prompt:
      "an adult Indian female model with dusky warm skin, a sculpted low updo, a tall 5 ft 9 in figure, high-end editorial makeup and a statement gold choker",
  },
  {
    id: "m-in-09",
    name: "Arjun",
    group: "Indian Male",
    description: "Warm brown skin, short textured hair, kurta styling.",
    skinTone: "Warm brown",
    hair: "Short textured black hair",
    body: "6 ft 0 in, lean",
    prompt:
      "an adult Indian male model with warm brown skin, short textured black hair, a lean 6 ft 0 in figure, clean grooming and an elegant kurta",
  },
  {
    id: "m-in-10",
    name: "Vikram",
    group: "Indian Male",
    description: "Deep-brown skin, beard, ceremonial styling.",
    skinTone: "Deep brown",
    hair: "Short cropped hair, trimmed beard",
    body: "6 ft 1 in, athletic",
    prompt:
      "an adult Indian male model with deep-brown skin, short cropped hair with a trimmed beard, an athletic 6 ft 1 in figure and a formal sherwani-style presentation",
  },
  {
    id: "m-in-11",
    name: "Rohan",
    group: "Indian Male",
    description: "Wheatish skin, clean shaven, minimal studio look.",
    skinTone: "Wheatish",
    hair: "Neat side part",
    body: "5 ft 10 in, slim",
    prompt:
      "an adult Indian male model with wheatish skin, neat side-parted hair, clean shaven, a slim 5 ft 10 in figure and a minimal studio presentation",
  },
  {
    id: "m-in-12",
    name: "Aditya",
    group: "Indian Male",
    description: "Medium skin, long hair, artistic editorial look.",
    skinTone: "Medium",
    hair: "Shoulder-length dark hair",
    body: "6 ft 0 in, lean",
    prompt:
      "an adult Indian male model with medium skin, shoulder-length dark hair, a lean 6 ft 0 in figure and an artistic editorial presentation",
  },
  {
    id: "m-int-13",
    name: "Elena",
    group: "International",
    description: "Olive skin, dark wavy hair, Mediterranean look.",
    skinTone: "Olive",
    hair: "Dark wavy hair",
    body: "5 ft 8 in, slender",
    prompt:
      "an adult international female model with olive skin, dark wavy hair, a slender 5 ft 8 in figure and natural editorial makeup",
  },
  {
    id: "m-int-14",
    name: "Amara",
    group: "International",
    description: "Deep-brown skin, cropped natural hair, strong editorial.",
    skinTone: "Deep brown",
    hair: "Cropped natural hair",
    body: "5 ft 9 in, athletic",
    prompt:
      "an adult international female model with deep-brown skin, cropped natural hair, an athletic 5 ft 9 in figure and bold minimal editorial makeup",
  },
  {
    id: "m-int-15",
    name: "Sofia",
    group: "International",
    description: "Fair skin, long auburn hair, soft classic look.",
    skinTone: "Fair",
    hair: "Long auburn hair",
    body: "5 ft 7 in, slim",
    prompt:
      "an adult international female model with fair skin, long auburn hair, a slim 5 ft 7 in figure and soft classic makeup",
  },
  {
    id: "m-int-16",
    name: "Noah",
    group: "International",
    description: "Light skin, short brown hair, modern catalog.",
    skinTone: "Light",
    hair: "Short brown hair",
    body: "6 ft 1 in, lean",
    prompt:
      "an adult international male model with light skin, short brown hair, a lean 6 ft 1 in figure and clean modern grooming",
  },
  {
    id: "m-int-17",
    name: "Kenji",
    group: "International",
    description: "East Asian appearance, sleek black hair, editorial.",
    skinTone: "Light warm",
    hair: "Sleek black hair",
    body: "5 ft 10 in, slim",
    prompt:
      "an adult East Asian male model with light warm skin, sleek black hair, a slim 5 ft 10 in figure and minimal editorial grooming",
  },
  {
    id: "m-int-18",
    name: "Zara",
    group: "International",
    description: "South Asian diaspora look, curly hair, warm smile.",
    skinTone: "Caramel",
    hair: "Loose curls",
    body: "5 ft 6 in, medium",
    prompt:
      "an adult international female model of South Asian heritage with caramel skin, loose curls, a medium 5 ft 6 in figure and warm natural makeup",
  },
  {
    id: "m-man-19",
    name: "Glossy Black Mannequin",
    group: "Mannequins",
    description: "Full-length glossy black female mannequin with no facial features.",
    skinTone: "Glossy black",
    hair: "Sculpted smooth head",
    body: "Full-length, elegant posture",
    prompt:
      "a glossy black full-length female mannequin with a smooth seamless finish, no facial features, sculpted head, elegant upright posture",
  },
  {
    id: "m-man-20",
    name: "Matte White Mannequin",
    group: "Mannequins",
    description: "Ivory matte full-length female mannequin.",
    skinTone: "Ivory white",
    hair: "Smooth sculpted head",
    body: "Full-length, elegant posture",
    prompt:
      "an elegant ivory white full-length female mannequin with a matte smooth finish, no facial features, sculpted head, graceful posture",
  },
  {
    id: "m-man-21",
    name: "Headless Black Mannequin",
    group: "Mannequins",
    description: "Headless black torso and legs for clean catalog images.",
    skinTone: "Glossy black",
    hair: "Headless",
    body: "Full-length, headless",
    prompt:
      "a headless glossy black full-length female mannequin with a smooth seamless finish, no head and no facial features, upright posture",
  },
  {
    id: "m-man-22",
    name: "Headless White Mannequin",
    group: "Mannequins",
    description: "Headless white torso and legs with an ivory finish.",
    skinTone: "Matte white",
    hair: "Headless",
    body: "Full-length, headless",
    prompt:
      "a headless matte white full-length female mannequin with a smooth ivory finish, no head and no facial features, upright posture",
  },
  {
    id: "m-man-23",
    name: "Black Dress Form",
    group: "Mannequins",
    description: "Tailored black dress form for garment construction shots.",
    skinTone: "Matte black",
    hair: "Dress form",
    body: "Torso form on a stand",
    prompt:
      "a tailored matte black dress form on a slim metal stand, no head and no arms, professional atelier presentation",
  },
  {
    id: "m-man-24",
    name: "Linen Dress Form",
    group: "Mannequins",
    description: "Natural linen-covered dress form, warm studio feel.",
    skinTone: "Natural linen",
    hair: "Dress form",
    body: "Torso form on a stand",
    prompt:
      "a natural linen-covered dress form on a slim wooden stand, no head and no arms, warm minimal studio presentation",
  },
  {
    id: "m-int-25",
    name: "Priya",
    group: "International",
    description: "Brown skin, sleek ponytail, contemporary look.",
    skinTone: "Brown",
    hair: "Sleek high ponytail",
    body: "5 ft 8 in, tall",
    prompt:
      "an adult international female model with brown skin, a sleek high ponytail, a tall 5 ft 8 in figure and contemporary clean makeup",
  },
];

export function modelReferenceImage(id: string): string {
  return `/models/${id}.jpg`;
}

export const MODEL_LIBRARY: ModelProfile[] = MODEL_PROFILES.map((profile) => ({
  ...profile,
  referenceImage: modelReferenceImage(profile.id),
}));
