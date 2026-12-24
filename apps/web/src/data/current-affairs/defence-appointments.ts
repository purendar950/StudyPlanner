import type { CurrentAffairsQuiz } from "./types";

export const defenceQuiz: CurrentAffairsQuiz = {
  id: "defence-appointments",
  number: 4,
  title: "Current Affairs: Defence and Appointments",
  shortTitle: "Defence & Appointments",
  subtitle: "Military Exercises 2026 · Country & Place · Key Constitutional & Defence Posts",
  icon: "shield",
  tone: "violet",
  questions: [
    {
      id: "df-01",
      q: "Mountain Guardian exercise is conducted between India and which country?",
      options: ["Mongolia","UAE","USA","Japan"],
      answer: 1,
      solution:
        "Mountain Guardian is a military exercise between India and the UAE, held at Chaubatia, Uttarakhand. Remember the 'three Guardians': Mountain = UAE; Dharma and Veer = Japan.",
    },
    {
      id: "df-02",
      q: "Yudh Abhyas (22nd) is a military exercise between India and which country?",
      options: ["Thailand","Russia","Japan","USA"],
      answer: 3,
      solution:
        "Yudh Abhyas (22nd edition) is conducted between India and the USA at Auli and Mahajan. Vajra Prahar (16th) is also an India–USA exercise.",
    },
    {
      id: "df-03",
      q: "Vajra Prahar (16th) is a military exercise between India and which country?",
      options: ["USA","Kazakhstan","France","UAE"],
      answer: 0,
      solution:
        "Vajra Prahar (16th edition) is an India–USA exercise held at Bakloh, Himachal. Yudh Abhyas (22nd) is also between India and the USA.",
    },
    {
      id: "df-04",
      q: "Dharma Guardian (7th) is a military exercise between India and which country?",
      options: ["Japan","Mongolia","Kyrgyzstan","UAE"],
      answer: 0,
      solution:
        "Dharma Guardian (7th edition) is between India and Japan, held at Chaubatia, Uttarakhand. Veer Guardian is also with Japan.",
    },
    {
      id: "df-05",
      q: "Veer Guardian exercise is conducted between India and which country?",
      options: ["UAE","USA","Japan","Seychelles"],
      answer: 2,
      solution:
        "Veer Guardian is an exercise between the Indian Air Force and Japan, held at Jodhpur. The 'three Guardians' trick: Mountain = UAE; Dharma and Veer = Japan.",
    },
    {
      id: "df-06",
      q: "Nomadic Elephant (18th) is a military exercise between India and which country?",
      options: ["Uzbekistan","Kazakhstan","Mongolia","Kyrgyzstan"],
      answer: 2,
      solution:
        "Nomadic Elephant (18th edition) is an India–Mongolia exercise held at Pithoragarh, Uttarakhand.",
    },
    {
      id: "df-07",
      q: "Khanjar (13th) is a military exercise between India and which country?",
      options: ["Mongolia","Kazakhstan","Kyrgyzstan","Uzbekistan"],
      answer: 2,
      solution:
        "Khanjar (13th edition) is an India–Kyrgyzstan exercise held at Missamari, Assam. KAZIND is the exercise with Kazakhstan.",
    },
    {
      id: "df-08",
      q: "Maitree (15th) is a military exercise between India and which country?",
      options: ["Sri Lanka","Thailand","Seychelles","France"],
      answer: 1,
      solution:
        "Maitree (15th edition) is an India–Thailand exercise held at Surat Thani, Thailand.",
    },
    {
      id: "df-09",
      q: "KAZIND (9th) is a military exercise between India and which country?",
      options: ["Kazakhstan","Uzbekistan","Russia","Kyrgyzstan"],
      answer: 0,
      solution:
        "KAZIND (9th edition) is an India–Kazakhstan exercise held at Oskemen, Kazakhstan.",
    },
    {
      id: "df-10",
      q: "Dustlik exercise is conducted between India and which country?",
      options: ["Kazakhstan","Kyrgyzstan","Uzbekistan","Mongolia"],
      answer: 2,
      solution:
        "Dustlik is an India–Uzbekistan exercise held at Namangan, Uzbekistan.",
    },
    {
      id: "df-11",
      q: "SLINEX (13th) is a naval exercise between India and which country?",
      options: ["France","Seychelles","Thailand","Sri Lanka"],
      answer: 3,
      solution:
        "SLINEX (13th edition) is a naval exercise between India and Sri Lanka, held at Visakhapatnam.",
    },
    {
      id: "df-12",
      q: "Varuna (24th) is a naval exercise between India and which country?",
      options: ["Sri Lanka","USA","France","Russia"],
      answer: 2,
      solution:
        "Varuna (24th edition) is a naval exercise between India and France, held at Toulon, France.",
    },
    {
      id: "df-13",
      q: "INDRA exercise is conducted between India and which country?",
      options: ["Russia","France","USA","Japan"],
      answer: 0,
      solution:
        "INDRA is an India–Russia exercise held at Vladivostok, Russia.",
    },
    {
      id: "df-14",
      q: "Lamitiye (11th) is a military exercise between India and which country?",
      options: ["Thailand","France","Sri Lanka","Seychelles"],
      answer: 3,
      solution:
        "Lamitiye (11th edition) is an India–Seychelles exercise held in Seychelles.",
    },
    {
      id: "df-15",
      q: "MILAN (13th) is what kind of exercise?",
      options: ["Bilateral army exercise with the USA","Bilateral air force exercise with Japan","Bilateral naval exercise with France","Multilateral naval exercise"],
      answer: 3,
      solution:
        "MILAN (13th edition) is a multilateral naval exercise held at Visakhapatnam, Andhra Pradesh.",
    },
    {
      id: "df-16",
      q: "Mountain Guardian exercise was held at which place?",
      options: ["Auli and Mahajan","Bakloh, Himachal","Chaubatia, Uttarakhand","Jodhpur, Rajasthan"],
      answer: 2,
      solution:
        "Mountain Guardian (India–UAE) was held at Chaubatia, Uttarakhand. Dharma Guardian (India–Japan) was also held at Chaubatia.",
    },
    {
      id: "df-17",
      q: "Yudh Abhyas (22nd) exercise was held at which place?",
      options: ["Pithoragarh, Uttarakhand","Bakloh, Himachal","Chaubatia, Uttarakhand","Auli and Mahajan"],
      answer: 3,
      solution:
        "Yudh Abhyas (22nd edition) between India and the USA was held at Auli and Mahajan.",
    },
    {
      id: "df-18",
      q: "Vajra Prahar (16th) exercise was held at which place?",
      options: ["Auli and Mahajan","Jodhpur, Rajasthan","Missamari, Assam","Bakloh, Himachal"],
      answer: 3,
      solution:
        "Vajra Prahar (16th edition) between India and the USA was held at Bakloh, Himachal.",
    },
    {
      id: "df-19",
      q: "Dharma Guardian (7th) exercise was held at which place?",
      options: ["Bakloh, Himachal","Jodhpur, Rajasthan","Pithoragarh, Uttarakhand","Chaubatia, Uttarakhand"],
      answer: 3,
      solution:
        "Dharma Guardian (7th edition) between India and Japan was held at Chaubatia, Uttarakhand.",
    },
    {
      id: "df-20",
      q: "Veer Guardian exercise was held at which place?",
      options: ["Missamari, Assam","Jodhpur","Visakhapatnam","Chaubatia, Uttarakhand"],
      answer: 1,
      solution:
        "Veer Guardian, an air force exercise between India and Japan, was held at Jodhpur, Rajasthan.",
    },
    {
      id: "df-21",
      q: "Nomadic Elephant (18th) exercise was held at which place?",
      options: ["Auli and Mahajan","Pithoragarh, Uttarakhand","Chaubatia, Uttarakhand","Bakloh, Himachal"],
      answer: 1,
      solution:
        "Nomadic Elephant (18th edition) between India and Mongolia was held at Pithoragarh, Uttarakhand.",
    },
    {
      id: "df-22",
      q: "Khanjar (13th) exercise was held at which place?",
      options: ["Pithoragarh, Uttarakhand","Surat Thani, Thailand","Oskemen, Kazakhstan","Missamari, Assam"],
      answer: 3,
      solution:
        "Khanjar (13th edition) between India and Kyrgyzstan was held at Missamari, Assam.",
    },
    {
      id: "df-23",
      q: "Maitree (15th) exercise was held at which place?",
      options: ["Missamari, Assam","Toulon, France","Surat Thani, Thailand","Visakhapatnam, Andhra Pradesh"],
      answer: 2,
      solution:
        "Maitree (15th edition) between India and Thailand was held at Surat Thani, Thailand.",
    },
    {
      id: "df-24",
      q: "KAZIND (9th) exercise was held at which place?",
      options: ["Bishkek, Kyrgyzstan","Vladivostok, Russia","Namangan, Uzbekistan","Oskemen, Kazakhstan"],
      answer: 3,
      solution:
        "KAZIND (9th edition) between India and Kazakhstan was held at Oskemen, Kazakhstan.",
    },
    {
      id: "df-25",
      q: "Dustlik exercise was held at which place?",
      options: ["Surat Thani, Thailand","Oskemen, Kazakhstan","Namangan, Uzbekistan","Missamari, Assam"],
      answer: 2,
      solution:
        "Dustlik, the India–Uzbekistan exercise, was held at Namangan, Uzbekistan.",
    },
    {
      id: "df-26",
      q: "SLINEX (13th) exercise was held at which place?",
      options: ["Vladivostok, Russia","Toulon, France","Visakhapatnam","Jodhpur"],
      answer: 2,
      solution:
        "SLINEX (13th edition), the naval exercise between India and Sri Lanka, was held at Visakhapatnam, Andhra Pradesh.",
    },
    {
      id: "df-27",
      q: "Varuna (24th) exercise was held at which place?",
      options: ["Vladivostok, Russia","Visakhapatnam","Toulon, France","Jodhpur"],
      answer: 2,
      solution:
        "Varuna (24th edition), the naval exercise between India and France, was held at Toulon, France.",
    },
    {
      id: "df-28",
      q: "INDRA exercise was held at which place?",
      options: ["Toulon, France","Namangan, Uzbekistan","Vladivostok, Russia","Visakhapatnam"],
      answer: 2,
      solution:
        "INDRA, the India–Russia exercise, was held at Vladivostok, Russia.",
    },
    {
      id: "df-29",
      q: "Lamitiye (11th) exercise was held at which place?",
      options: ["Seychelles","Toulon, France","Surat Thani, Thailand","Oskemen, Kazakhstan"],
      answer: 0,
      solution:
        "Lamitiye (11th edition), the India–Seychelles exercise, was held in Seychelles.",
    },
    {
      id: "df-30",
      q: "MILAN (13th) multilateral naval exercise was held at which place?",
      options: ["Vladivostok, Russia","Toulon, France","Visakhapatnam","Jodhpur"],
      answer: 2,
      solution:
        "MILAN (13th edition), a multilateral naval exercise, was held at Visakhapatnam, Andhra Pradesh. SLINEX was also held at Visakhapatnam.",
    },
    {
      id: "df-31",
      q: "The 22nd edition of which exercise was held in 2026?",
      options: ["Nomadic Elephant","Dharma Guardian","Vajra Prahar","Yudh Abhyas"],
      answer: 3,
      solution:
        "Yudh Abhyas (22nd) is the India–USA exercise held at Auli and Mahajan.",
    },
    {
      id: "df-32",
      q: "The 16th edition of which exercise was held in 2026?",
      options: ["Varuna","Yudh Abhyas","Maitree","Vajra Prahar"],
      answer: 3,
      solution:
        "Vajra Prahar (16th) is the India–USA exercise held at Bakloh, Himachal.",
    },
    {
      id: "df-33",
      q: "The 7th edition of which exercise was held in 2026?",
      options: ["Khanjar","Mountain Guardian","Dharma Guardian","Veer Guardian"],
      answer: 2,
      solution:
        "Dharma Guardian (7th) is the India–Japan exercise held at Chaubatia, Uttarakhand.",
    },
    {
      id: "df-34",
      q: "The 18th edition of which exercise was held in 2026?",
      options: ["Nomadic Elephant","Vajra Prahar","Maitree","Yudh Abhyas"],
      answer: 0,
      solution:
        "Nomadic Elephant (18th) is the India–Mongolia exercise held at Pithoragarh, Uttarakhand.",
    },
    {
      id: "df-35",
      q: "The 13th edition of which exercise was held in 2026?",
      options: ["Lamitiye","SLINEX","KAZIND","Khanjar"],
      answer: 3,
      solution:
        "Khanjar (13th) is the India–Kyrgyzstan exercise held at Missamari, Assam.",
    },
    {
      id: "df-36",
      q: "The 15th edition of which exercise was held in 2026?",
      options: ["Maitree","Yudh Abhyas","Varuna","Khanjar"],
      answer: 0,
      solution:
        "Maitree (15th) is the India–Thailand exercise held at Surat Thani, Thailand.",
    },
    {
      id: "df-37",
      q: "The 9th edition of which exercise was held in 2026?",
      options: ["Dustlik","INDRA","Khanjar","KAZIND"],
      answer: 3,
      solution:
        "KAZIND (9th) is the India–Kazakhstan exercise held at Oskemen, Kazakhstan.",
    },
    {
      id: "df-38",
      q: "The 13th edition of which naval exercise was held in 2026?",
      options: ["Varuna","MILAN","INDRA","SLINEX"],
      answer: 3,
      solution:
        "SLINEX (13th) is the India–Sri Lanka naval exercise held at Visakhapatnam.",
    },
    {
      id: "df-39",
      q: "The 24th edition of which naval exercise was held in 2026?",
      options: ["INDRA","SLINEX","Varuna","MILAN"],
      answer: 2,
      solution:
        "Varuna (24th) is the India–France naval exercise held at Toulon, France.",
    },
    {
      id: "df-40",
      q: "The 11th edition of which exercise was held in 2026?",
      options: ["Maitree","KAZIND","Khanjar","Lamitiye"],
      answer: 3,
      solution:
        "Lamitiye (11th) is the India–Seychelles exercise held in Seychelles.",
    },
    {
      id: "df-41",
      q: "The 13th edition of which multilateral naval exercise was held in 2026?",
      options: ["SLINEX","Varuna","INDRA","MILAN"],
      answer: 3,
      solution:
        "MILAN (13th) is a multilateral naval exercise held at Visakhapatnam, Andhra Pradesh.",
    },
    {
      id: "df-42",
      q: "Under the 'three Guardians' trick, which exercise is with the UAE?",
      options: ["Mountain Guardian","Nomadic Elephant","Veer Guardian","Dharma Guardian"],
      answer: 0,
      solution:
        "Mountain Guardian is the India–UAE exercise. Dharma Guardian and Veer Guardian are both with Japan.",
    },
    {
      id: "df-43",
      q: "Veer Guardian exercise is conducted with which country's air force?",
      options: ["France","Japan","UAE","USA"],
      answer: 1,
      solution:
        "Veer Guardian is an exercise between the Indian Air Force and Japan, held at Jodhpur.",
    },
    {
      id: "df-44",
      q: "SLINEX is a naval exercise between India and which country?",
      options: ["France","Seychelles","Thailand","Sri Lanka"],
      answer: 3,
      solution:
        "SLINEX (13th) is a naval exercise between India and Sri Lanka, held at Visakhapatnam.",
    },
    {
      id: "df-45",
      q: "Varuna is a naval exercise between India and which country?",
      options: ["Sri Lanka","USA","France","Russia"],
      answer: 2,
      solution:
        "Varuna (24th) is a naval exercise between India and France, held at Toulon, France.",
    },
    {
      id: "df-46",
      q: "MILAN 2026 (13th edition) is best described as which kind of exercise?",
      options: ["A bilateral air force exercise with Japan","A multilateral naval exercise","A bilateral army exercise with the UAE","A bilateral naval exercise with Sri Lanka"],
      answer: 1,
      solution:
        "MILAN is a multilateral naval exercise. Its 13th edition was held at Visakhapatnam, Andhra Pradesh.",
    },
    {
      id: "df-47",
      q: "Which exercise was held at Missamari, Assam?",
      options: ["Khanjar","KAZIND","Lamitiye","Dustlik"],
      answer: 0,
      solution:
        "Khanjar (13th), the India–Kyrgyzstan exercise, was held at Missamari, Assam.",
    },
    {
      id: "df-48",
      q: "Which exercise was held at Jodhpur?",
      options: ["Veer Guardian","Dharma Guardian","Vajra Prahar","Mountain Guardian"],
      answer: 0,
      solution:
        "Veer Guardian, the air force exercise between India and Japan, was held at Jodhpur, Rajasthan.",
    },
    {
      id: "df-49",
      q: "Who is the President of India (as of December 2026)?",
      options: ["Ram Nath Kovind","Droupadi Murmu","Pranab Mukherjee","C. P. Radhakrishnan"],
      answer: 1,
      solution:
        "Droupadi Murmu is the President of India as of December 2026. C. P. Radhakrishnan is the Vice President.",
    },
    {
      id: "df-50",
      q: "Who is the Vice President of India (as of December 2026)?",
      options: ["Droupadi Murmu","Jagdeep Dhankhar","C. P. Radhakrishnan","M. Venkaiah Naidu"],
      answer: 2,
      solution:
        "C. P. Radhakrishnan is the Vice President of India as of December 2026. Droupadi Murmu is the President.",
    },
    {
      id: "df-51",
      q: "Who is the 53rd Chief Justice of India (as of December 2026)?",
      options: ["Justice Surya Kant","Justice Sanjiv Khanna","Justice N. V. Ramana","Justice D. Y. Chandrachud"],
      answer: 0,
      solution:
        "Justice Surya Kant is the 53rd Chief Justice of India as of December 2026.",
    },
    {
      id: "df-52",
      q: "Who is the Chief of Defence Staff (as of December 2026)?",
      options: ["Air Chief Marshal Ashutosh Dixit","General N. S. Raja Subramani","General Dhiraj Seth","Admiral Krishna Swaminathan"],
      answer: 1,
      solution:
        "General N. S. Raja Subramani is the Chief of Defence Staff. General Dhiraj Seth is the Army Chief, Admiral Krishna Swaminathan the Navy Chief and Air Chief Marshal Ashutosh Dixit the Air Force Chief.",
    },
    {
      id: "df-53",
      q: "Who is the Chief of the Army Staff (as of December 2026)?",
      options: ["General Manoj Pande","General N. S. Raja Subramani","General Dhiraj Seth","General Upendra Dwivedi"],
      answer: 2,
      solution:
        "General Dhiraj Seth is the Army Chief as of December 2026. General N. S. Raja Subramani is the Chief of Defence Staff.",
    },
    {
      id: "df-54",
      q: "Who is the Chief of the Naval Staff (as of December 2026)?",
      options: ["Admiral R. Hari Kumar","Admiral Dinesh K. Tripathi","Admiral Krishna Swaminathan","Admiral Karambir Singh"],
      answer: 2,
      solution:
        "Admiral Krishna Swaminathan is the Navy Chief as of December 2026.",
    },
    {
      id: "df-55",
      q: "Who is the Chief of the Air Staff (as of December 2026)?",
      options: ["Air Chief Marshal V. R. Chaudhari","Air Chief Marshal A. P. Singh","Air Chief Marshal R. K. S. Bhadauria","Air Chief Marshal Ashutosh Dixit"],
      answer: 3,
      solution:
        "Air Chief Marshal Ashutosh Dixit is the Air Force Chief as of December 2026.",
    },
    {
      id: "df-56",
      q: "Who is the Governor of the Reserve Bank of India (RBI) as of December 2026?",
      options: ["Sanjay Malhotra","Shaktikanta Das","Urjit Patel","Raghuram Rajan"],
      answer: 0,
      solution:
        "Sanjay Malhotra is the RBI Governor as of December 2026.",
    },
    {
      id: "df-57",
      q: "Who is the Chief Election Commissioner (CEC) of India as of December 2026?",
      options: ["Sunil Arora","Sushil Chandra","Rajiv Kumar","Gyanesh Kumar"],
      answer: 3,
      solution:
        "Gyanesh Kumar is the Chief Election Commissioner of India as of December 2026.",
    },
    {
      id: "df-58",
      q: "Who is the Comptroller and Auditor General (CAG) of India as of December 2026?",
      options: ["Shashi Kant Sharma","G. C. Murmu","Rajiv Mehrishi","K. Sanjay Murthy"],
      answer: 3,
      solution:
        "K. Sanjay Murthy is the Comptroller and Auditor General (CAG) of India as of December 2026.",
    },
    {
      id: "df-59",
      q: "Who is the Attorney General of India as of December 2026?",
      options: ["R. Venkataramani","Tushar Mehta","K. K. Venugopal","Mukul Rohatgi"],
      answer: 0,
      solution:
        "R. Venkataramani is the Attorney General of India as of December 2026.",
    },
    {
      id: "df-60",
      q: "Who is the Chairman of ISRO as of December 2026?",
      options: ["K. Sivan","A. S. Kiran Kumar","V. Narayanan","S. Somanath"],
      answer: 2,
      solution:
        "V. Narayanan is the ISRO Chairman as of December 2026.",
    },
    {
      id: "df-61",
      q: "Who is the Chairman of DRDO as of December 2026?",
      options: ["Samir V. Kamat","V. K. Saraswat","Jagannath Nayak","G. Satheesh Reddy"],
      answer: 2,
      solution:
        "Jagannath Nayak is the DRDO Chairman as of December 2026. ISRO Chairman is V. Narayanan.",
    },
    {
      id: "df-62",
      q: "Agni is which type of missile?",
      options: ["Air-to-air missile","Surface-to-surface ballistic missile","Supersonic cruise missile","Surface-to-air missile"],
      answer: 1,
      solution:
        "Agni is a surface-to-surface ballistic missile. Akash is a surface-to-air missile and BrahMos is a supersonic cruise missile developed by India and Russia.",
    },
    {
      id: "df-63",
      q: "Akash is which type of missile?",
      options: ["Surface-to-air missile","Anti-tank missile","Air-to-air missile","Surface-to-surface ballistic missile"],
      answer: 0,
      solution:
        "Akash is a surface-to-air missile used for air defence. Agni is a surface-to-surface ballistic missile.",
    },
    {
      id: "df-64",
      q: "BrahMos is a supersonic cruise missile developed jointly by India and which country?",
      options: ["Russia","USA","France","Israel"],
      answer: 0,
      solution:
        "BrahMos is a supersonic cruise missile developed by India and Russia. It is named after the rivers Brahmaputra and Moskva.",
    },
    {
      id: "df-65",
      q: "BrahMos missile is named after which two rivers?",
      options: ["Brahmaputra and Mekong","Brahmaputra and Moskva","Brahmaputra and Mississippi","Beas and Moskva"],
      answer: 1,
      solution:
        "BrahMos is named after the rivers Brahmaputra (India) and Moskva (Russia). It is a supersonic cruise missile developed by India and Russia.",
    },
    {
      id: "df-66",
      q: "Who is known as the 'Missile Man of India'?",
      options: ["Dr Homi J. Bhabha","Dr Vikram Sarabhai","Dr C. V. Raman","Dr A. P. J. Abdul Kalam"],
      answer: 3,
      solution:
        "Dr A. P. J. Abdul Kalam is known as the 'Missile Man of India'. Dr Vikram Sarabhai is called the father of the Indian space programme.",
    },
  ],
};
