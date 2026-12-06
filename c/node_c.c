/* node_c.c (É5) : nœud C, décision et allocation des portes.

   Reçoit du nœud A (TCP, port 5003) : GATE_DOWN, GATE_UP, DECISION_REQ (voir common/PROTOCOL.md).

   Tâches temps réel (module rt_tasks.h d'É4) :
     T5 moteur de décision, périodique 50 ms, D = 50 ms : choisit la prochaine demande de la file
        - fixed : ordre d'arrivée (priorité fixe, sans IA)
        - ai    : score = risque + attente / 500 ms (le vieillissement évite la famine)
     T4 allocation des portes, sporadique (inter-arrivée min. 100 ms), D = 100 ms :
        réserve une porte (sémaphore compteur + mutex), calcule le chemin passager et notifie
     ALERTE critique, D = 50 ms : déclenchée par une porte hors service ou un dépassement de T5

   Choix de la porte : parmi les portes libres évaluées par A, celle au risque minimal ;
   option "first" : la première porte libre (pour isoler l'apport du choix de porte).
   Une nouvelle demande pour un vol annule son affectation précédente (réallocation en direct).

   ./bin/node_c fixed|ai [first] [rt]      (rt = SCHED_FIFO, lancer avec sudo)
   Ctrl-C : arrêt propre et tableau des temps de réponse des tâches. */
#include "rt_tasks.h"
#include <signal.h>
#include <errno.h>
#include <sys/socket.h>
#include <netinet/in.h>

#define PORT        5003
#define QMAX        64     /* demandes en attente au maximum */
#define NG          3      /* nombre de portes */
#define EXCLUDED    9.0    /* risque 9 = porte exclue par le nœud A */
#define BATCH_MS    20     /* fenêtre de regroupement : une rafale est comparée en entier */
#define MAX_WAIT_MS 100    /* au-delà, on n'attend plus la fin de la rafale */
#define AGING_MS    500.0  /* vieillissement : +1 de score par 500 ms d'attente */
#define T4_MIN_MS   100    /* inter-arrivée minimale de T4 (hypothèse du tableau d'É4) */

/* ---------------- demandes de décision ---------------- */
typedef struct {
  char flight[16];
  double risk;          /* risque minimal du vol : sa priorité en mode ai */
  double r[NG];         /* risque si le vol est affecté à la porte i (9 = exclue) */
  int64_t t0;           /* ts_ns de l'événement initial (mesure de bout en bout) */
  int64_t arrival;      /* arrivée dans la file (vieillissement) */
  long seq, ev_id;
} job_t;

static job_t q[QMAX];                   /* file des demandes, protégée par qm */
static int qn = 0;
static long seqc = 0;
static int64_t last_arrival = 0;
static pthread_mutex_t qm = PTHREAD_MUTEX_INITIALIZER;

static job_t aq[RT_QUEUE];              /* demandes choisies par T5, en attente de T4 (FIFO) */
static int aq_head = 0, aq_n = 0;
static pthread_mutex_t am = PTHREAD_MUTEX_INITIALIZER;

static int ai_mode = 0;                 /* 0 = fixed, 1 = ai */
static int min_risk = 1;                /* 1 = porte au risque minimal, 0 = première porte libre */

/* ---------------- portes : sémaphore compteur + mutex ---------------- */
static const char *GN[NG] = {"G12", "G15", "G18"};
static int gstate[NG];                  /* 0 libre, 1 occupée, 2 hors service */
static char gowner[NG][16];             /* vol affecté à la porte */
static sem_t gsem;                      /* invariant : valeur = nombre de portes à l'état 0 */
static pthread_mutex_t gm = PTHREAD_MUTEX_INITIALIZER;

static int gate_index(const char *name){
  for (int i = 0; i < NG; i++) if (!strcmp(GN[i], name)) return i;
  return -1;
}
static void gates_print_locked(void){
  printf("   portes :");
  for (int i = 0; i < NG; i++)
    printf(" %s=%s", GN[i], gstate[i] == 0 ? "libre" : gstate[i] == 2 ? "hors-service" : gowner[i]);
  printf("\n");
}
/* libère la porte tenue par le vol (appelée avec gm verrouillé) */
static void release_locked(const char *flight){
  for (int i = 0; i < NG; i++)
    if (gstate[i] == 1 && !strcmp(gowner[i], flight)) {
      gstate[i] = 0; gowner[i][0] = '\0';
      sem_post(&gsem);
    }
}
static void gate_release_flight(const char *flight){
  pthread_mutex_lock(&gm);
  release_locked(flight);
  pthread_mutex_unlock(&gm);
}
/* Réserve une porte pour le vol. Renvoie l'indice, ou -1 (aucune porte : bus de secours). */
static int gate_reserve(const job_t *j){
  int g = -1;
  pthread_mutex_lock(&gm);
  release_locked(j->flight);                    /* un vol ne tient jamais deux portes */
  if (sem_trywait(&gsem) == 0) {                /* il reste au moins une porte libre */
    for (int i = 0; i < NG; i++) {
      if (gstate[i] != 0 || j->r[i] >= EXCLUDED) continue;     /* occupée, ou non évaluée par A */
      if (g < 0 || (min_risk && j->r[i] < j->r[g])) g = i;      /* première libre, ou la moins risquée */
    }
    if (g >= 0) { gstate[g] = 1; snprintf(gowner[g], sizeof gowner[g], "%s", j->flight); }
    else sem_post(&gsem);                       /* aucune porte libre utilisable : on rend le jeton */
  }
  gates_print_locked();
  pthread_mutex_unlock(&gm);
  return g;
}
static void gate_down(const char *name, long ev_id){
  int i = gate_index(name);
  if (i < 0) { printf("GATE_DOWN : porte inconnue %s (ignoré)\n", name); return; }
  pthread_mutex_lock(&gm);
  if (gstate[i] == 0) sem_trywait(&gsem);       /* une porte libre de moins */
  if (gstate[i] == 1) printf("GATE_DOWN : %s perd la porte %s (A va demander une réallocation)\n", gowner[i], name);
  gstate[i] = 2; gowner[i][0] = '\0';
  printf("GATE_DOWN %s (ev %ld)\n", name, ev_id);
  gates_print_locked();
  pthread_mutex_unlock(&gm);
  rt_alert_raise(ev_id, "porte %s hors service", name);
}
static void gate_up(const char *name, long ev_id){
  int i = gate_index(name);
  if (i < 0) { printf("GATE_UP : porte inconnue %s (ignoré)\n", name); return; }
  pthread_mutex_lock(&gm);
  if (gstate[i] == 2) { gstate[i] = 0; sem_post(&gsem); }
  printf("GATE_UP %s (ev %ld)\n", name, ev_id);
  gates_print_locked();
  pthread_mutex_unlock(&gm);
}

/* ---------------- file des demandes ---------------- */
static void enqueue(job_t *j){
  gate_release_flight(j->flight);               /* la nouvelle demande annule l'ancienne affectation */
  pthread_mutex_lock(&qm);
  int64_t n = now_ns();
  last_arrival = n;
  int k = -1;
  for (int i = 0; i < qn; i++) if (!strcmp(q[i].flight, j->flight)) k = i;
  if (k >= 0) {                                 /* le vol attend déjà : on remplace ses données */
    j->seq = q[k].seq; j->arrival = q[k].arrival;
    q[k] = *j;
  } else if (qn < QMAX) {
    j->seq = seqc++; j->arrival = n;
    q[qn++] = *j;
  } else {
    printf("file pleine : demande de %s rejetée\n", j->flight);
  }
  pthread_mutex_unlock(&qm);
}
/* indice de la prochaine demande selon la politique (appelée avec qm verrouillé) */
static int pick(int64_t n){
  int best = -1; double bs = 0;
  for (int i = 0; i < qn; i++) {
    double s = ai_mode ? q[i].risk + (n - q[i].arrival) / 1e6 / AGING_MS
                       : -(double)q[i].seq;    /* fixed : le plus ancien d'abord */
    if (best < 0 || s > bs) { best = i; bs = s; }
  }
  return best;
}

/* ---------------- tâches T5 et T4 ---------------- */
static rt_task_t T4, T5;
static long last_k = -1000;

/* T5 : toutes les 50 ms, choisit au plus une demande et la confie à T4.
   T4 n'est libérée qu'une fois par 100 ms au plus : l'hypothèse d'inter-arrivée
   minimale d'É4 est garantie, donc son analyse de charge reste valable. */
static void t5_work(rt_task_t *t, long k, void *arg){
  (void)arg;
  int64_t n = now_ns(); job_t j; int got = 0;
  pthread_mutex_lock(&qm);
  if (qn > 0 && (k - last_k) * T5.P >= T4_MIN_MS) {
    int64_t oldest = q[0].arrival;
    for (int i = 1; i < qn; i++) if (q[i].arrival < oldest) oldest = q[i].arrival;
    if (n - last_arrival >= (int64_t)BATCH_MS * 1000000 || n - oldest >= (int64_t)MAX_WAIT_MS * 1000000) {
      int b = pick(n);
      j = q[b]; q[b] = q[--qn];
      got = 1; last_k = k;
    }
  }
  pthread_mutex_unlock(&qm);
  if (!got) return;
  busy_ms(t->C);                                /* évaluation de la décision (calcul simulé, C du tableau) */
  pthread_mutex_lock(&am);
  int ok = aq_n < RT_QUEUE;
  if (ok) { aq[(aq_head + aq_n) % RT_QUEUE] = j; aq_n++; }
  pthread_mutex_unlock(&am);
  if (ok) rt_release(&T4, j.ev_id);
  else printf("T4 saturée : demande de %s perdue\n", j.flight);
}

/* T4 : réserve la porte puis calcule le chemin passager et notifie (calcul simulé) */
static void t4_work(rt_task_t *t, long ev_id, void *arg){
  (void)arg; (void)ev_id;
  job_t j;
  pthread_mutex_lock(&am);
  j = aq[aq_head]; aq_head = (aq_head + 1) % RT_QUEUE; aq_n--;
  pthread_mutex_unlock(&am);
  int g = gate_reserve(&j);
  busy_ms(t->C);                                /* chemin passager + notification */
  double resp = (now_ns() - j.t0) / 1e6;
  printf("DECISION %s priorité=%.3f porte=%s risque_porte=%.3f réponse=%.1f ms depuis l'événement [%s, porte : %s]\n",
         j.flight, j.risk, g >= 0 ? GN[g] : "AUCUNE->bus", g >= 0 ? j.r[g] : 0.0, resp,
         ai_mode ? "IA" : "FIXE", min_risk ? "risque min" : "première libre");
  log_event("C", j.ev_id, "decision", "%s porte=%s risque_porte=%.3f priorite=%.3f mode=%s reponse_ms=%.1f",
            j.flight, g >= 0 ? GN[g] : "bus", g >= 0 ? j.r[g] : 0.0, j.risk,
            ai_mode ? "ai" : "fixed", resp);
}

/* ---------------- réception des messages du nœud A ---------------- */
static void *client(void *arg){
  FILE *f = fdopen((int)(intptr_t)arg, "r");
  if (!f) { close((int)(intptr_t)arg); return NULL; }
  char line[2048];
  while (fgets(line, sizeof line, f)) {
    cJSON *m = cJSON_Parse(line);
    if (!m) { printf("message JSON invalide ignoré\n"); continue; }
    const char *type = mstr(m, "type");
    long ev_id = (long)pnum(m, "ev_id", -1);
    if (type && (!strcmp(type, "GATE_DOWN") || !strcmp(type, "GATE_UP"))) {
      const char *g = pstr(m, "gate");
      if (g) { if (!strcmp(type, "GATE_DOWN")) gate_down(g, ev_id); else gate_up(g, ev_id); }
    } else if (type && !strcmp(type, "DECISION_REQ")) {
      const char *fl = pstr(m, "flight");
      if (fl) {
        job_t j; memset(&j, 0, sizeof j);
        snprintf(j.flight, sizeof j.flight, "%s", fl);
        j.risk = pnum(m, "risk", 0);
        j.t0 = mll(m, "ts_ns", now_ns());
        j.ev_id = ev_id;
        for (int i = 0; i < NG; i++) {          /* risque par porte : r_G12, r_G15, r_G18 */
          char key[16]; snprintf(key, sizeof key, "r_%s", GN[i]);
          j.r[i] = pnum(m, key, EXCLUDED);
        }
        printf("DECISION_REQ %s risque=%.3f (G12 %.3f, G15 %.3f, G18 %.3f) ev %ld\n",
               j.flight, j.risk, j.r[0], j.r[1], j.r[2], ev_id);
        enqueue(&j);
      }
    }                                            /* type inconnu : ignoré (protocole) */
    cJSON_Delete(m);
  }
  fclose(f);
  return NULL;
}

/* ---------------- arrêt propre (Ctrl-C) ---------------- */
static volatile sig_atomic_t stop_req = 0;
static int listen_fd = -1;
static void on_signal(int s){ (void)s; stop_req = 1; if (listen_fd >= 0) shutdown(listen_fd, SHUT_RDWR); }

int main(int argc, char **argv){
  int rt = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "ai")) ai_mode = 1;
    else if (!strcmp(argv[i], "fixed")) ai_mode = 0;
    else if (!strcmp(argv[i], "first")) min_risk = 0;
    else if (!strcmp(argv[i], "rt")) rt = 1;
    else { fprintf(stderr, "Utilisation : ./bin/node_c fixed|ai [first] [rt]\n"); return 2; }
  }
  setvbuf(stdout, NULL, _IOLBF, 0);
  signal(SIGPIPE, SIG_IGN);
  struct sigaction sa; memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_signal;                    /* sans SA_RESTART : accept() est interrompu */
  sigaction(SIGINT, &sa, NULL); sigaction(SIGTERM, &sa, NULL);

  sem_init(&gsem, 0, NG);                       /* trois portes libres au départ */

  listen_fd = socket(AF_INET, SOCK_STREAM, 0);
  int one = 1;
  setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
  struct sockaddr_in a; memset(&a, 0, sizeof a);
  a.sin_family = AF_INET; a.sin_port = htons(PORT); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (bind(listen_fd, (struct sockaddr *)&a, sizeof a) < 0 || listen(listen_fd, 8) < 0) {
    perror("bind"); fprintf(stderr, "Le port %d est déjà pris : pkill node_c\n", PORT); return 1;
  }

  T5 = (rt_task_t){ .name = "T5_decision", .node = "C", .kind = RT_PERIODIC, .P = 50, .C = 20, .D = 50,
                    .prio = 90, .critical = true, .fn = t5_work };
  T4 = (rt_task_t){ .name = "T4_portes", .node = "C", .kind = RT_SPORADIC, .P = T4_MIN_MS, .C = 40, .D = 100,
                    .prio = 85, .verbose = true, .fn = t4_work };
  if (rt_alert_start("C", rt) || rt_start(&T5, rt) || rt_start(&T4, rt)) return 1;

  printf("Nœud C (décision) sur :%d, ordre %s, porte au %s, %s\n", PORT,
         ai_mode ? "IA (risque + vieillissement)" : "FIXE (ordre d'arrivée)",
         min_risk ? "risque minimal" : "premier libre", rt ? "SCHED_FIFO" : "ordonnanceur normal");

  while (!stop_req) {
    int c = accept(listen_fd, NULL, NULL);
    if (c < 0) { if (errno == EINTR || stop_req) continue; perror("accept"); continue; }
    pthread_t th;
    if (pthread_create(&th, NULL, client, (void *)(intptr_t)c) == 0) pthread_detach(th);
    else close(c);
  }

  rt_stop(&T5); rt_stop(&T4); rt_alert_stop();
  printf("\n");
  rt_task_t *all[] = { &T5, &T4, &RT_ALERT };
  rt_report(all, 3, stdout);
  fflush(stdout);
  _exit(0);   /* pas exit() : il peut bloquer si un thread client est encore dans fgets() */
}
