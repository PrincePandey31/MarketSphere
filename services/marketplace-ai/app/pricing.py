from pydantic import BaseModel, ConfigDict, Field

MAX_MINOR = 2_147_483_647


class PricingInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    subtotal_minor: int = Field(ge=1, le=MAX_MINOR)
    discount_bps: int = Field(default=0, ge=0, le=10000)
    commission_bps: int = Field(default=0, ge=0, le=10000)


class PricingOutput(BaseModel):
    currency: str = "INR"
    subtotal_minor: int
    discount_minor: int
    total_minor: int
    commission_minor: int
    seller_net_minor: int


def calculate(data: PricingInput) -> PricingOutput:
    discount = data.subtotal_minor * data.discount_bps // 10000
    total = data.subtotal_minor - discount
    commission = total * data.commission_bps // 10000
    return PricingOutput(subtotal_minor=data.subtotal_minor,
                         discount_minor=discount, total_minor=total,
                         commission_minor=commission, seller_net_minor=total - commission)
