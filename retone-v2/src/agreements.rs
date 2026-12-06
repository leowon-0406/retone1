use super::*;
use sqlx::types::Json as DbJson;

#[derive(Serialize, Deserialize)]
struct Suggestion {
    author: String,
    text: String,
    mine: bool,
}

#[derive(Serialize)]
pub(super) struct Agreement {
    id: Uuid,
    room_id: Uuid,
    task: String,
    assignee: String,
    deadline: String,
    source_message_id: Option<Uuid>,
    version: i32,
    can_edit: bool,
    my_confirmed_version: Option<i32>,
    suggestions: Vec<Suggestion>,
    legacy_pinned: bool,
    revision_note: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct AgreementFields {
    task: String,
    assignee: String,
    deadline: String,
}

impl AgreementFields {
    fn clean(self) -> Result<Self, StatusCode> {
        let task: String = self.task.trim().chars().take(100).collect();
        if task.is_empty() {
            return Err(StatusCode::BAD_REQUEST);
        }
        let clean_optional = |value: &str, limit| {
            if value.trim().is_empty() {
                "미정".into()
            } else {
                value.trim().chars().take(limit).collect()
            }
        };
        Ok(Self {
            task,
            assignee: clean_optional(&self.assignee, 24),
            deadline: clean_optional(&self.deadline, 40),
        })
    }
}

#[derive(Deserialize)]
pub(super) struct NewAgreement {
    room_id: Uuid,
    source_message_id: Option<Uuid>,
    #[serde(flatten)]
    fields: AgreementFields,
}

#[derive(Deserialize)]
pub(super) struct UpdateAgreement {
    version: i32,
    #[serde(flatten)]
    fields: AgreementFields,
}

#[derive(Deserialize)]
pub(super) struct AgreementResponse {
    version: Option<i32>,
    suggestion: Option<String>,
}

pub(super) async fn list<'e>(
    db: impl sqlx::Executor<'e, Database = sqlx::Postgres>,
    user: Uuid,
    room: Option<Uuid>,
    id: Option<Uuid>,
) -> Result<Vec<Agreement>, StatusCode> {
    type Row = (
        Uuid,
        Uuid,
        String,
        String,
        String,
        Option<Uuid>,
        i32,
        bool,
        Option<i32>,
        DbJson<Vec<Suggestion>>,
        bool,
        Option<String>,
    );
    let rows = sqlx::query_as::<_, Row>(
        "SELECT a.id,a.room_id,a.task,a.assignee_name,a.deadline_text,a.source_message_id,
                a.version,COALESCE(a.created_by=$1,false),mine.confirmed_version,
                COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'author',u.name,'text',r.suggestion,'mine',r.user_id=$1) ORDER BY r.updated_at DESC)
                  FROM retone_v2.agreement_responses r JOIN retone_v2.users u ON u.id=r.user_id
                  WHERE r.agreement_id=a.id AND r.suggestion IS NOT NULL
                    AND (a.created_by=$1 OR r.user_id=$1)),'[]'::jsonb),
                a.confirmations>0,a.revision_note
         FROM retone_v2.agreements a
         JOIN retone_v2.room_members m ON m.room_id=a.room_id AND m.user_id=$1
         LEFT JOIN retone_v2.agreement_responses mine ON mine.agreement_id=a.id AND mine.user_id=$1
         WHERE a.completed_at IS NULL AND ($2::uuid IS NULL OR a.room_id=$2)
               AND ($3::uuid IS NULL OR a.id=$3)
         ORDER BY a.created_at DESC, a.id",
    )
    .bind(user).bind(room).bind(id).fetch_all(db).await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                room_id,
                task,
                assignee,
                deadline,
                source_message_id,
                version,
                can_edit,
                my_confirmed_version,
                suggestions,
                legacy_pinned,
                revision_note,
            )| {
                Agreement {
                    id,
                    room_id,
                    task,
                    assignee,
                    deadline,
                    source_message_id,
                    version,
                    can_edit,
                    my_confirmed_version,
                    suggestions: suggestions.0,
                    legacy_pinned,
                    revision_note,
                }
            },
        )
        .collect())
}

pub(super) async fn create(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<NewAgreement>,
) -> Result<Json<Agreement>, StatusCode> {
    let user = require_user(&app, &headers).await?;
    let fields = input.fields.clean()?;
    require_room_member(&app, input.room_id, user).await?;
    if let Some(source) = input.source_message_id {
        let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM retone_v2.messages WHERE id=$1 AND room_id=$2 AND sender_id=$3 AND deleted_at IS NULL)")
            .bind(source).bind(input.room_id).bind(user).fetch_one(&app.db).await
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        if !valid {
            return Err(StatusCode::BAD_REQUEST);
        }
    }
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO retone_v2.agreements(id,room_id,task,assignee_name,deadline_text,source_message_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)")
        .bind(id).bind(input.room_id).bind(fields.task).bind(fields.assignee).bind(fields.deadline)
        .bind(input.source_message_id).bind(user).execute(&app.db).await
        .map_err(|err| if err.as_database_error().is_some_and(|e| e.is_unique_violation()) {
            StatusCode::CONFLICT
        } else { StatusCode::INTERNAL_SERVER_ERROR })?;
    read_one(&app.db, user, id).await
}

async fn read_one<'e>(
    db: impl sqlx::Executor<'e, Database = sqlx::Postgres>,
    user: Uuid,
    id: Uuid,
) -> Result<Json<Agreement>, StatusCode> {
    list(db, user, None, Some(id))
        .await?
        .into_iter()
        .next()
        .map(Json)
        .ok_or(StatusCode::NOT_FOUND)
}

async fn lock_agreement(
    db: &mut sqlx::PgConnection,
    user: Uuid,
    id: Uuid,
) -> Result<(Option<Uuid>, i32), StatusCode> {
    sqlx::query_as(
        "SELECT a.created_by,a.version FROM retone_v2.agreements a
        JOIN retone_v2.room_members m ON m.room_id=a.room_id AND m.user_id=$2
        WHERE a.id=$1 AND a.completed_at IS NULL FOR UPDATE OF a FOR SHARE OF m",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(db)
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    .ok_or(StatusCode::NOT_FOUND)
}

pub(super) async fn respond(
    State(app): State<App>,
    Path((id, action)): Path<(Uuid, String)>,
    headers: HeaderMap,
    Json(input): Json<AgreementResponse>,
) -> Result<Json<Agreement>, StatusCode> {
    let user = require_user(&app, &headers).await?;
    let suggestion = input
        .suggestion
        .unwrap_or_default()
        .trim()
        .chars()
        .take(300)
        .collect::<String>();
    if !matches!(action.as_str(), "confirm" | "revise")
        || (action == "revise" && suggestion.is_empty())
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut tx = app
        .db
        .begin()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let (_, version) = lock_agreement(&mut tx, user, id).await?;
    if input.version.is_some_and(|submitted| submitted != version) {
        return Err(StatusCode::CONFLICT);
    }
    if action == "confirm" {
        sqlx::query("INSERT INTO retone_v2.agreement_responses(agreement_id,user_id,confirmed_version) VALUES($1,$2,$3)
            ON CONFLICT(agreement_id,user_id) DO UPDATE SET confirmed_version=EXCLUDED.confirmed_version")
            .bind(id).bind(user).bind(version).execute(&mut *tx).await
    } else {
        sqlx::query("INSERT INTO retone_v2.agreement_responses(agreement_id,user_id,suggestion) VALUES($1,$2,$3)
            ON CONFLICT(agreement_id,user_id) DO UPDATE SET suggestion=EXCLUDED.suggestion, updated_at=NOW()")
            .bind(id).bind(user).bind(suggestion).execute(&mut *tx).await
    }.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let result = read_one(&mut *tx, user, id).await?;
    tx.commit()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(result)
}

pub(super) async fn edit(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<UpdateAgreement>,
) -> Result<Json<Agreement>, StatusCode> {
    let user = require_user(&app, &headers).await?;
    let fields = input.fields.clean()?;
    let mut tx = app
        .db
        .begin()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let (owner, version) = lock_agreement(&mut tx, user, id).await?;
    if owner != Some(user) {
        return Err(StatusCode::FORBIDDEN);
    }
    if input.version != version {
        return Err(StatusCode::CONFLICT);
    }
    let changed = sqlx::query("UPDATE retone_v2.agreements SET task=$2,assignee_name=$3,deadline_text=$4,
        version=version+1,revision_note=NULL WHERE id=$1 AND (task,assignee_name,deadline_text) IS DISTINCT FROM ($2,$3,$4)")
        .bind(id).bind(fields.task).bind(fields.assignee).bind(fields.deadline).execute(&mut *tx).await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?.rows_affected();
    if changed > 0 {
        sqlx::query("UPDATE retone_v2.agreement_responses SET suggestion=NULL WHERE agreement_id=$1 AND suggestion IS NOT NULL")
            .bind(id).execute(&mut *tx).await.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    }
    let result = read_one(&mut *tx, user, id).await?;
    tx.commit()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(result)
}
