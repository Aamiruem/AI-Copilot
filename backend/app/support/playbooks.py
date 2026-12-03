"""Call playbooks: one safe voice engine, configured per industry and per call purpose.

An industry playbook says what the business offers (catalog noun), what gets booked (site visit, appointment, test
drive ...), which questions qualify a lead, and how answers turn into a lead score. A call purpose says why the call
happens: support (the original case flow), sales (answer queries + qualify + book), booking, follow_up, reminder or
survey. The deterministic safety rules in conversation.py (opt-out, human, call back later, stop) apply to all.
"""
from __future__ import annotations

from dataclasses import dataclass, field

PURPOSES = {
    "support": "Customer support case",
    "sales": "Enquiry: answer questions, qualify the lead, book a visit",
    "booking": "Book an appointment / visit",
    "follow_up": "Follow up an interested lead",
    "reminder": "Appointment reminder and confirmation",
    "survey": "Feedback survey",
}


@dataclass(frozen=True)
class Field:
    key: str
    question_en: str
    question_hi: str
    # words that, when heard, fill this field with the matched phrase (cheap rule-based extraction without a model)
    patterns: tuple[str, ...] = ()
    weight: int = 10  # contribution to the lead score when answered


@dataclass(frozen=True)
class Playbook:
    id: str
    label: str
    item: str  # what the catalog lists
    items: str
    booking: str  # what gets booked
    fields: tuple[Field, ...] = field(default_factory=tuple)


BUDGET = Field("budget", "What budget range do you have in mind?", "आपका बजट लगभग कितना है?",
               (r"(?:₹|rs\.?|inr)?\s*\d+(?:\.\d+)?\s*(?:lakh|lac|lakhs|crore|cr|k|thousand|million|l\b)",), 20)
TIMELINE = Field("timeline", "When are you planning to decide?", "आप कब तक फ़ैसला करना चाहते हैं?",
                 (r"(?:this|next) (?:week|month|year)|immediately|asap|urgent(?:ly)?|within \d+ (?:days|weeks|months)|"
                  r"\d+ (?:days|weeks|months)|turant|jaldi|is mahine|agle mahine",), 20)
LOCATION = Field("location", "Which area or city do you prefer?", "आप कौन सा इलाका या शहर पसंद करेंगे?", (), 15)

PLAYBOOKS: dict[str, Playbook] = {
    "real_estate": Playbook(
        "real_estate", "Real estate", "property", "projects and properties", "site visit",
        (
            LOCATION,
            Field("type", "Are you looking for a flat, a villa, a plot or commercial space? How many bedrooms?",
                  "आप फ्लैट, विला, प्लॉट या कमर्शियल जगह देख रहे हैं? कितने बेडरूम?",
                  (r"\d\s*bhk|\d bed(?:room)?s?|flat|apartment|villa|plot|row ?house|penthouse|studio|"
                   r"office|shop|commercial",), 15),
            BUDGET,
            TIMELINE,
            Field("financing", "Will you need a home loan?", "क्या आपको होम लोन की ज़रूरत होगी?",
                  (r"home loan|loan|bank finance|self[- ]funded|cash|own funds",), 10),
            Field("purpose", "Is it for living yourself or as an investment?", "क्या यह खुद रहने के लिए है या निवेश के लिए?",
                  (r"invest(?:ment|ing)?|rental|self[- ]use|to live|end use|for my family",), 10),
        ),
    ),
    "healthcare": Playbook(
        "healthcare", "Healthcare / clinic", "service", "doctors and services", "appointment",
        (
            Field("service", "Which doctor or service do you need?", "आपको किस डॉक्टर या सेवा की ज़रूरत है?", (), 20),
            Field("preferred_time", "What day and time suit you?", "आपके लिए कौन सा दिन और समय ठीक है?", (), 15),
            Field("new_patient", "Have you visited us before?", "क्या आप पहले हमारे यहाँ आ चुके हैं?",
                  (r"first time|new patient|visited before|old patient|returning",), 10),
        ),
    ),
    "education": Playbook(
        "education", "Education / coaching", "course", "courses and batches", "counselling session",
        (
            Field("course", "Which course or subject are you interested in?", "आपकी किस कोर्स या विषय में रुचि है?", (), 20),
            Field("level", "What is your current class, qualification or experience?",
                  "आपकी वर्तमान कक्षा, योग्यता या अनुभव क्या है?", (), 10),
            Field("mode", "Do you prefer online or classroom?", "आप ऑनलाइन पसंद करेंगे या क्लासरूम?",
                  (r"online|offline|classroom|hybrid|weekend",), 10),
            BUDGET,
            TIMELINE,
        ),
    ),
    "automobile": Playbook(
        "automobile", "Automobile dealer", "vehicle", "models and variants", "test drive",
        (
            Field("model", "Which model or type of vehicle are you considering?", "आप कौन सा मॉडल या गाड़ी देख रहे हैं?",
                  (r"suv|sedan|hatchback|ev|electric|petrol|diesel|cng|bike|scooter",), 20),
            BUDGET,
            Field("exchange", "Do you have a vehicle to exchange?", "क्या आपके पास बदलने के लिए कोई पुरानी गाड़ी है?",
                  (r"exchange|trade[- ]in|old car|old bike",), 10),
            Field("financing", "Will you need a loan?", "क्या आपको लोन की ज़रूरत होगी?", (r"loan|finance|emi|cash",), 10),
            TIMELINE,
        ),
    ),
    "hospitality": Playbook(
        "hospitality", "Hotel / restaurant", "offer", "rooms, menus and packages", "booking",
        (
            Field("date", "For which date?", "किस तारीख़ के लिए?", (), 20),
            Field("guests", "For how many people?", "कितने लोगों के लिए?", (r"\d+\s*(?:people|persons|guests|pax|log)",), 15),
            Field("occasion", "Is it for a special occasion?", "क्या कोई ख़ास मौका है?",
                  (r"birthday|anniversary|wedding|party|meeting|conference",), 5),
        ),
    ),
    "salon_spa": Playbook(
        "salon_spa", "Salon / spa", "service", "services", "appointment",
        (
            Field("service", "Which service would you like?", "आप कौन सी सेवा लेना चाहेंगे?", (), 20),
            Field("preferred_time", "What day and time suit you?", "आपके लिए कौन सा दिन और समय ठीक है?", (), 15),
        ),
    ),
    "insurance_finance": Playbook(
        "insurance_finance", "Insurance / finance", "plan", "plans and products", "consultation",
        (
            Field("need", "What would you like to cover or finance?", "आप किस चीज़ के लिए कवर या फ़ाइनेंस चाहते हैं?",
                  (r"health|life|term|motor|car|home|travel|personal loan|home loan|business loan|investment",), 20),
            BUDGET,
            TIMELINE,
        ),
    ),
    "retail": Playbook(
        "retail", "Retail / e-commerce", "product", "products", "store visit or demo",
        (
            Field("product", "Which product are you looking for?", "आप कौन सा प्रोडक्ट ढूंढ रहे हैं?", (), 20),
            BUDGET,
            TIMELINE,
        ),
    ),
    "general": Playbook(
        "general", "Any business", "offering", "products and services", "appointment",
        (
            Field("need", "What are you looking for?", "आप क्या ढूंढ रहे हैं?", (), 20),
            BUDGET,
            TIMELINE,
        ),
    ),
}


def get(industry: str) -> Playbook:
    return PLAYBOOKS.get(industry or "general", PLAYBOOKS["general"])


def catalog() -> list[dict]:
    """For the settings UI."""
    return [{"id": p.id, "label": p.label, "item": p.item, "items": p.items, "booking": p.booking,
             "questions": [f.question_en for f in p.fields]} for p in PLAYBOOKS.values()]


# ------------------------------------------------------------------ languages
# code -> (display name, Twilio speech/TTS language, Google neural voice used for <Say>)
LANGUAGES: dict[str, tuple[str, str, str]] = {
    "en": ("English (India)", "en-IN", ""),  # voice from settings.voice_en
    "hi": ("Hindi", "hi-IN", ""),  # voice from settings.voice_hi
    "ta": ("Tamil", "ta-IN", "Google.ta-IN-Standard-A"),
    "te": ("Telugu", "te-IN", "Google.te-IN-Standard-A"),
    "mr": ("Marathi", "mr-IN", "Google.mr-IN-Standard-A"),
    "bn": ("Bengali", "bn-IN", "Google.bn-IN-Standard-A"),
    "gu": ("Gujarati", "gu-IN", "Google.gu-IN-Standard-A"),
    "kn": ("Kannada", "kn-IN", "Google.kn-IN-Standard-A"),
    "ml": ("Malayalam", "ml-IN", "Google.ml-IN-Standard-A"),
    "pa": ("Punjabi", "pa-IN", "Google.pa-IN-Standard-A"),
    "ur": ("Urdu", "ur-IN", "Google.ur-IN-Standard-A"),
    # Assamese: no Assamese speech/TTS voice is offered on Twilio <Say>/<Gather>, so it uses the Bengali-script
    # voice and recogniser (closest available). Replies are still written in Assamese by the model.
    "as": ("Assamese", "bn-IN", "Google.bn-IN-Standard-A"),
    "es": ("Spanish", "es-ES", "Google.es-ES-Neural2-A"),
    "fr": ("French", "fr-FR", "Google.fr-FR-Neural2-A"),
    "de": ("German", "de-DE", "Google.de-DE-Neural2-A"),
    "ar": ("Arabic", "ar-XA", "Google.ar-XA-Standard-A"),
    "pt": ("Portuguese", "pt-BR", "Google.pt-BR-Neural2-A"),
}
# "speak in tamil" / "tamil mein" / the language's own name -> code
LANGUAGE_WORDS = {
    "english": "en", "angrezi": "en", "hindi": "hi", "हिंदी": "hi", "हिन्दी": "hi", "tamil": "ta", "தமிழ்": "ta",
    "telugu": "te", "తెలుగు": "te", "marathi": "mr", "मराठी": "mr", "bengali": "bn", "bangla": "bn", "বাংলা": "bn",
    "gujarati": "gu", "ગુજરાતી": "gu", "kannada": "kn", "ಕನ್ನಡ": "kn", "malayalam": "ml", "മലയാളം": "ml",
    "punjabi": "pa", "ਪੰਜਾਬੀ": "pa",
    "assamese": "as", "asomiya": "as", "অসমীয়া": "as", "urdu": "ur", "اردو": "ur", "spanish": "es", "español": "es", "french": "fr",
    "français": "fr", "german": "de", "deutsch": "de", "arabic": "ar", "العربية": "ar", "portuguese": "pt",
}


def language_name(code: str) -> str:
    return LANGUAGES.get(code, LANGUAGES["en"])[0]
