// Package scheduler handles discovery schedule persistence and execution.
// WO-059: Filter sets are persisted alongside schedules.
package scheduler

import (
	"time"

	"github.com/airtel-ubrnms/discovery-service/internal/model"
)

// DiscoverySchedule represents a saved discovery schedule with filter set.
// Unlike RediscoverySchedule (which references an existing scope run by ID),
// DiscoverySchedule persists the full scope and filter criteria so that the
// next run can replay the same probe without depending on a prior run record.
type DiscoverySchedule struct {
	ID        string                  `bson:"_id" json:"id"`
	Name      string                  `bson:"name" json:"name"`
	CronExpr  string                  `bson:"cronExpr" json:"cronExpr"`
	Scope     []model.ScopeEntry      `bson:"scope" json:"scope"`
	Filters   []model.DiscoveryFilter `bson:"filters" json:"filters"`
	// Community is never persisted — it must be supplied at trigger time.
	Community string `bson:"-" json:"-"`
	LastRunAt *time.Time `bson:"lastRunAt,omitempty" json:"lastRunAt,omitempty"`
	NextRunAt *time.Time `bson:"nextRunAt,omitempty" json:"nextRunAt,omitempty"`
	Enabled   bool       `bson:"enabled" json:"enabled"`
}

// ScheduleHandler manages DiscoverySchedule CRUD and filter set association.
// In production, inject a MongoDB collection for persistence; this stub
// satisfies the interface so the scheduler package compiles cleanly.
type ScheduleHandler struct {
	// In production: inject MongoDB collection
}

// NewScheduleHandler constructs a no-op ScheduleHandler for local/test use.
func NewScheduleHandler() *ScheduleHandler {
	return &ScheduleHandler{}
}

// Save persists a DiscoverySchedule (including its filter set) to the backing
// store.  The Community field is explicitly excluded (security constraint).
func (h *ScheduleHandler) Save(schedule DiscoverySchedule) error {
	// Production implementation: upsert to MongoDB using schedule.ID as _id.
	// Community string is never serialised (tagged bson:"-").
	_ = schedule
	return nil
}

// Load retrieves a DiscoverySchedule by ID.
// Returns (nil, nil) when no schedule is found with the given ID.
func (h *ScheduleHandler) Load(id string) (*DiscoverySchedule, error) {
	// Production implementation: find one document from MongoDB by _id.
	_ = id
	return nil, nil
}
