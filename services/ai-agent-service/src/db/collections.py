"""MongoDB collection setup — WO-023.

Creates ai_insights collection with:
  - TTL index (90 days on generatedAt)
  - Compound query indexes for common access patterns
"""
from motor.motor_asyncio import AsyncIOMotorDatabase


async def setup_ai_insights_collection(db: AsyncIOMotorDatabase) -> None:
    """Create ai_insights collection with TTL index (90 days) and compound indexes."""
    collection = db["ai_insights"]

    # TTL index: expire documents after 90 days
    await collection.create_index("generatedAt", expireAfterSeconds=90 * 24 * 3600)

    # Compound query indexes for common access patterns
    await collection.create_index(
        [("deviceId", 1), ("status", 1), ("generatedAt", -1)]
    )
    await collection.create_index(
        [("insightType", 1), ("severity", 1), ("status", 1)]
    )
